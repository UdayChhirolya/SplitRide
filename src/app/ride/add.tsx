import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { averageKmh, formatDuration, formatRupees } from '@/domain/format';
import { haversineM } from '@/domain/geo';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { confirm, notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, Card, DayPicker, Icon, NumberField, Segmented, Text, TimeField, atMinutes, minutesOf, startOfDayTs } from '@/ui';

type Who = 'me' | 'mate' | 'together';
type KmMode = 'trip' | 'meter';
/** Roads wind: a straight line between two places is about 1.3× shorter than the ride. */
const ROAD_FACTOR = 1.3;
const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const num = (s: string) => { const v = parseFloat(s.replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };

/**
 * Add a ride the phone missed (no phone on the bike, tracking was off), or
 * correct a finished one. Both riders see every change with its reason in
 * the bike's history, so nothing can be changed quietly.
 */
export default function RideEntry() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { rides, me, mate, meId, hasPartner, settings, inv, places, odometer } = useBikeView();
  const bikes = useBike((s) => s.bikes);
  const currentBike = useBike((s) => s.groupId);
  const editing = id ? rides.find((r) => r.id === id) : undefined;

  const [now] = useState(() => Date.now());
  const clock = useNow(30_000);
  const initStart = editing?.startedAt ?? Math.floor((now - 40 * 60_000) / 300_000) * 300_000;
  const initEnd = editing?.endedAt ?? Math.floor((now - 10 * 60_000) / 300_000) * 300_000;
  const initWho: Who = editing ? (editing.riderIds.length > 1 ? 'together' : editing.riderIds[0] === meId ? 'me' : 'mate') : 'me';

  const [day, setDay] = useState(startOfDayTs(initStart));
  const [startMin, setStartMin] = useState(minutesOf(initStart));
  const [endMin, setEndMin] = useState(minutesOf(initEnd));
  const [kmText, setKm] = useState(editing ? String(Math.round(editing.distanceKm * 100) / 100) : '');
  const [who, setWho] = useState<Who>(initWho);
  const [note, setNote] = useState(editing?.note ?? '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [kmMode, setKmMode] = useState<KmMode>('trip');
  const lastOdo = odometer.length ? [...odometer].sort((a, b) => b.at - a.at)[0].km : null;
  const [odoFrom, setOdoFrom] = useState(lastOdo != null ? String(Math.round(lastOdo)) : '');
  const [odoTo, setOdoTo] = useState('');
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [bikeId, setBikeId] = useState<string | null>(currentBike);
  const [trip, setTrip] = useState<string | null>(null);

  // Trips you make often (Flat → College), from rides that have place names:
  // one tap fills the usual distance and time.
  const usual = useMemo(() => {
    const by = new Map<string, { from: string; to: string; km: number[]; ms: number[] }>();
    rides.forEach((r) => {
      if (!r.from || !r.to || r.from === r.to || r.source === 'entered') return;
      const k = `${r.from}→${r.to}`;
      const e = by.get(k) ?? { from: r.from, to: r.to, km: [], ms: [] };
      e.km.push(r.distanceKm); e.ms.push(r.endedAt - r.startedAt);
      by.set(k, e);
    });
    return [...by.entries()].map(([key, e]) => ({ key, from: e.from, to: e.to, n: e.km.length, km: median(e.km), ms: median(e.ms) }))
      .sort((a, b) => b.n - a.n).slice(0, 4);
  }, [rides]);
  const from = places.find((p) => p.id === fromId);
  const to = places.find((p) => p.id === toId);
  const guessKm = from && to ? (haversineM(from, to) / 1000) * ROAD_FACTOR : null;

  const startedAt = atMinutes(day, startMin);
  // An end time earlier than the start means the ride went past midnight.
  const endedAt = endMin > startMin ? atMinutes(day, endMin) : atMinutes(day + 86_400_000 + 3_600_000, endMin);
  const ms = endedAt - startedAt;
  const meterKm = Math.max(0, num(odoTo) - num(odoFrom));
  const km = kmMode === 'meter' ? meterKm : num(kmText);
  const avg = averageKmh(km, ms);
  const riderIds = who === 'together' ? [me.id, mate.id] : who === 'me' ? [me.id] : [mate.id];
  const litres = km / (editing?.kmPerLitre ?? settings.kmPerLitre);

  // Other bikes' rides are not loaded here; their server checks overlaps.
  const otherBike = !!bikeId && bikeId !== currentBike;
  const clash = useMemo(
    () => (otherBike ? undefined : rides.find((r) => r.id !== id && r.startedAt < endedAt && startedAt < r.endedAt)),
    [rides, id, startedAt, endedAt, otherBike],
  );
  const timeError =
    endedAt > clock + 60_000 ? 'That time hasn’t happened yet.'
    : ms > 12 * 3_600_000 ? 'A ride can be at most 12 hours.'
    : ms < 60_000 ? 'The ride must be at least a minute long.'
    : clash ? `Overlaps another ride (${new Date(clash.startedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()}).`
    : null;
  const hasKm = kmMode === 'meter' ? !!odoTo : !!kmText;
  const kmError = kmMode === 'meter' && odoTo && num(odoTo) <= num(odoFrom) ? 'The end reading must be more than the start.'
    : hasKm && (km <= 0 || km > 500) ? 'Enter a distance between 0.1 and 500 km.'
    : hasKm && avg && avg > 130 ? `That is ${Math.round(avg)} km/h on average. Check the distance or times.` : null;
  const reasonOk = !editing || reason.trim().length >= 3;

  const changed = !editing || (
    Math.abs(editing.distanceKm - km) > 0.0005 || editing.startedAt !== startedAt || editing.endedAt !== endedAt
    || editing.riderIds.join() !== riderIds.join() || (editing.note ?? '') !== note.trim()
  );
  const canSave = hasKm && !timeError && !kmError && reasonOk && changed && !saving;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/rides'));

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const store = useBike.getState();
      if (editing) {
        await store.editRide(editing.id, reason.trim(), {
          ...(Math.abs(editing.distanceKm - km) > 0.0005 ? { distanceKm: km } : {}),
          ...(editing.startedAt !== startedAt ? { startedAt } : {}),
          ...(editing.endedAt !== endedAt ? { endedAt } : {}),
          ...(editing.riderIds.join() !== riderIds.join() ? { riderIds } : {}),
          ...((editing.note ?? '') !== note.trim() ? { note: note.trim() } : {}),
        });
      } else {
        // With no note, the places name the ride: "Flat → College".
        const label = from && to ? `${from.name} → ${to.name}` : trip;
        const text = note.trim() || label || undefined;
        await store.addPastRide({ startedAt, endedAt, distanceKm: Math.round(km * 1000) / 1000, riderIds: otherBike ? [me.id] : riderIds, note: text }, otherBike ? bikeId! : undefined);
      }
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      close();
    } catch (e) {
      setSaving(false);
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
  };

  const remove = () => {
    if (!editing) return;
    if (reason.trim().length < 3) { notify('Add a reason first', 'Write why this ride should go in “Reason for the change”. Your partner will see it.'); return; }
    confirm('Delete this ride?', 'Its fuel goes back into the tank. The ride stays in the change history.', 'Delete', () => {
      useBike.getState().deleteRide(editing.id, reason.trim());
      router.replace('/rides');
    });
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.nav, { paddingTop: Platform.OS === 'android' ? insets.top + space.xs : space.md, borderBottomColor: colors.separator }]}>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" style={styles.navSide}>
          <Text variant="callout" tone="brand">Cancel</Text>
        </Pressable>
        <Text variant="headline">{editing ? 'Edit ride' : 'Add a missed ride'}</Text>
        <Pressable onPress={save} disabled={!canSave} hitSlop={12} accessibilityRole="button" accessibilityState={{ disabled: !canSave }} style={[styles.navSide, { alignItems: 'flex-end' }]}>
          <Text variant="callout" tone={canSave ? 'brand' : 'tertiary'} style={{ fontFamily: fonts.semibold }}>Save</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.xl, paddingBottom: insets.bottom + space.xxxl }} keyboardShouldPersistTaps="handled">
        {!editing && (
          <View style={[styles.hint, { backgroundColor: colors.brandSoft }]}>
            <Icon name="information-circle" size={18} color={colors.brand} />
            <Text variant="footnote" style={{ flex: 1 }}>
              For rides the phone didn’t record. {hasPartner ? `${mate.name} will see this entry and who added it.` : 'Your partner will see who added it.'}
            </Text>
          </View>
        )}

        {!editing && bikes.length > 1 && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">Which bike</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
              {bikes.map((b) => (
                <Chip key={b.id} icon="bicycle" label={b.name} on={bikeId === b.id} onPress={() => setBikeId(b.id)} />
              ))}
            </ScrollView>
            {otherBike && <Text variant="footnote" tone="secondary">Saved on that bike, as your ride.</Text>}
          </View>
        )}

        {!editing && usual.length > 0 && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">Usual trips · tap to fill</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
              {usual.map((u) => (
                <Chip key={u.key} icon="repeat" label={`${u.from} → ${u.to}`} sub={`${u.km.toFixed(1)} km · ${formatDuration(u.ms)}`} on={trip === `${u.from} → ${u.to}`}
                  onPress={() => {
                    setTrip(`${u.from} → ${u.to}`);
                    setKmMode('trip');
                    setKm(String(Math.round(u.km * 10) / 10));
                    setEndMin((startMin + Math.max(1, Math.round(u.ms / 60_000))) % 1440);
                    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
                  }} />
              ))}
            </ScrollView>
          </View>
        )}

        <DayPicker label="Day" value={day} onChange={setDay} />

        <View style={{ gap: space.xs }}>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <TimeField label="Started" value={startMin} onChange={setStartMin} error={!!timeError} />
            <TimeField label="Ended" value={endMin} onChange={setEndMin} error={!!timeError} />
          </View>
          {timeError
            ? <Text variant="footnote" tone="danger">{timeError}</Text>
            : <Text variant="footnote" tone="secondary" numeric>{formatDuration(ms)}{endMin <= startMin ? ' · ends the next day' : ''}</Text>}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            {[10, 15, 20, 30, 45, 60].map((m) => (
              <Chip key={m} label={m < 60 ? `${m} min` : '1 hour'} on={ms === m * 60_000} onPress={() => setEndMin((startMin + m) % 1440)} small />
            ))}
          </ScrollView>
        </View>

        <View style={{ gap: space.sm }}>
          <Segmented<KmMode> options={[{ value: 'trip', label: 'Distance' }, { value: 'meter', label: 'Meter readings' }]} value={kmMode} onChange={setKmMode} />
          {kmMode === 'trip' ? (
            <NumberField label="Distance" suffix="km" placeholder="0.0" value={kmText} onChangeText={(t) => { setKm(t); setTrip(null); }} error={kmError ?? undefined}
              hint={guessKm ? undefined : 'Check the bike’s trip meter, or pick where you went below.'} />
          ) : (
            <View style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <NumberField label="Meter at start" suffix="km" placeholder="0" value={odoFrom} onChangeText={setOdoFrom} style={{ flex: 1 }} />
                <NumberField label="Meter at end" suffix="km" placeholder="0" value={odoTo} onChangeText={setOdoTo} style={{ flex: 1 }} />
              </View>
              {kmError ? <Text variant="footnote" tone="danger">{kmError}</Text>
                : meterKm > 0 ? <Text variant="footnote" tone="secondary" numeric>{meterKm.toFixed(1)} km on the meter</Text>
                : <Text variant="footnote" tone="secondary">{lastOdo != null ? 'Start is the last reading you saved.' : 'Read both numbers off the speedometer.'}</Text>}
            </View>
          )}

          {kmMode === 'trip' && places.length > 1 && (
            <View style={{ gap: space.xs }}>
              <Text variant="footnote" tone="secondary">Or pick where you went</Text>
              <PlaceRow label="From" places={places} value={fromId} onChange={setFromId} />
              <PlaceRow label="To" places={places} value={toId} onChange={setToId} />
              {guessKm != null && (
                <Pressable onPress={() => { setKm(String(Math.round(guessKm * 10) / 10)); setTrip(null); }} accessibilityRole="button"
                  style={({ pressed }) => [styles.guess, { backgroundColor: colors.brandSoft, opacity: pressed ? 0.7 : 1 }]}>
                  <Icon name="navigate" size={16} color={colors.brand} />
                  <Text variant="footnote" style={{ flex: 1 }}>About {guessKm.toFixed(1)} km by road. Tap to use it.</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Who rode</Text>
          <Segmented<Who>
            options={hasPartner
              ? [{ value: 'me', label: me.name }, { value: 'mate', label: mate.name }, { value: 'together', label: 'Together' }]
              : [{ value: 'me', label: me.name }]}
            value={who}
            onChange={setWho}
          />
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Note (optional)</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            maxLength={120}
            placeholder="e.g. Phone was at home"
            placeholderTextColor={colors.textTertiary}
            style={[styles.text, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          />
        </View>

        {km > 0 && !kmError && !timeError && (
          <Card style={{ gap: 4 }}>
            <Text variant="footnote" tone="secondary">This ride</Text>
            <Text variant="title3" numeric>
              {avg ? `${Math.round(avg)} km/h avg · ` : ''}{litres.toFixed(2)} L · ≈ {formatRupees(litres * inv.avgCostPerLitre, true)}
            </Text>
            <Text variant="footnote" tone="tertiary">
              {who === 'together' ? 'Split 50/50.' : `Charged to ${who === 'me' ? 'you' : mate.name}.`} Uses {editing?.kmPerLitre ?? settings.kmPerLitre} km/L.
            </Text>
          </Card>
        )}

        {editing && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">Reason for the change</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              maxLength={200}
              placeholder="e.g. GPS missed the first 3 km"
              placeholderTextColor={colors.textTertiary}
              style={[styles.text, { backgroundColor: colors.surface, borderColor: reason && !reasonOk ? colors.danger : colors.border, color: colors.text }]}
            />
            <Text variant="footnote" tone="secondary">The old and new values and this reason are saved in the change history. Both riders can see it.</Text>
          </View>
        )}

        {editing && <Button label="Delete this ride" variant="plain" size="md" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Chip({ label, sub, icon, on, onPress, small }: { label: string; sub?: string; icon?: 'bicycle' | 'repeat'; on: boolean; onPress: () => void; small?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ pressed }) => [small ? styles.chipSm : styles.chip, {
        backgroundColor: on ? colors.brand : colors.surface, borderColor: on ? colors.brand : colors.border,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      }]}>
      {icon && <Icon name={icon} size={15} color={on ? '#FFFFFF' : colors.brand} />}
      <View>
        <Text variant={small ? 'footnote' : 'callout'} color={on ? '#FFFFFF' : colors.text}>{label}</Text>
        {sub ? <Text variant="caption" color={on ? 'rgba(255,255,255,0.8)' : colors.textSecondary}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

function PlaceRow({ label, places, value, onChange }: { label: string; places: { id: string; name: string }[]; value: string | null; onChange: (id: string | null) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
      <Text variant="footnote" tone="secondary" style={{ width: 40 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        {places.map((p) => <Chip key={p.id} label={p.name} on={value === p.id} onPress={() => onChange(value === p.id ? null : p.id)} small />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  chipSm: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  guess: { flexDirection: 'row', alignItems: 'center', gap: space.xs, padding: space.sm, borderRadius: radius.md },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xl, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  navSide: { width: 72 },
  hint: { flexDirection: 'row', gap: space.xs, padding: space.sm, borderRadius: radius.md, alignItems: 'flex-start' },
  text: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 17, outlineStyle: 'none' } as never,
});
