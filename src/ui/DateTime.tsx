import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { fonts, radius, space, useTheme } from '@/theme';
import { Text } from './Text';

const DAY = 86_400_000;
export const startOfDayTs = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Minutes since midnight, local time. */
export const minutesOf = (ts: number) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
/** A local day plus minutes since midnight → timestamp (DST-safe through Date). */
export const atMinutes = (day: number, minutes: number) => { const d = new Date(day); d.setHours(0, minutes, 0, 0); return d.getTime(); };

/** A row of recent days: Today, Yesterday, Fri 27 … */
export function DayPicker({ value, onChange, days = 30, label }: { value: number; onChange: (day: number) => void; days?: number; label?: string }) {
  const { colors } = useTheme();
  const [today] = useState(() => startOfDayTs(Date.now()));
  const list = useMemo(() => Array.from({ length: days }, (_, i) => startOfDayTs(today - i * DAY + DAY / 2)), [today, days]);
  return (
    <View style={{ gap: space.xs }}>
      {label ? (
        <Text variant="footnote" tone="secondary">
          {label} · <Text variant="footnote" style={{ fontFamily: fonts.semibold }}>{new Date(value).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
        </Text>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space.xs }}
        contentOffset={{ x: Math.max(0, list.indexOf(startOfDayTs(value)) - 2) * (74 + space.xs), y: 0 }}
      >
        {list.map((d, i) => {
          const on = d === startOfDayTs(value);
          const dt = new Date(d);
          const top = i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dt.toLocaleDateString('en-IN', { weekday: 'short' });
          return (
            <Pressable
              key={d}
              onPress={() => onChange(d)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={dt.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
              style={[styles.day, { backgroundColor: on ? colors.text : colors.surface, borderColor: on ? colors.text : colors.border }]}
            >
              <Text variant="caption" style={{ color: on ? colors.background : colors.textSecondary }}>{top}</Text>
              <Text variant="headline" numeric style={{ color: on ? colors.background : colors.text }}>
                {dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Clock time typed as hour and minute, with an AM/PM switch. Value is minutes since midnight. */
export function TimeField({ label, value, onChange, error }: { label: string; value: number; onChange: (minutes: number) => void; error?: boolean }) {
  const { colors } = useTheme();
  const h24 = Math.floor(value / 60);
  const pm = h24 >= 12;
  // While typing, half-typed text ("1", "") is kept as a draft tied to the
  // value it was typed against; any outside change to the value wins.
  const [draft, setDraft] = useState<{ h: string; m: string; v: number } | null>(null);
  const live = draft && draft.v === value ? draft : null;
  const hText = live ? live.h : String(h24 % 12 || 12);
  const mText = live ? live.m : String(value % 60).padStart(2, '0');

  const commit = (hs: string, ms: string, isPm: boolean) => {
    const h = parseInt(hs, 10);
    const m = parseInt(ms, 10);
    const ok = Number.isFinite(h) && h >= 1 && h <= 12 && Number.isFinite(m) && m >= 0 && m <= 59;
    const next = ok ? ((h % 12) + (isPm ? 12 : 0)) * 60 + m : value;
    setDraft({ h: hs, m: ms, v: next });
    if (ok && next !== value) onChange(next);
  };
  const input = [styles.input, { color: colors.text, fontFamily: fonts.semibold }];

  return (
    <View style={{ gap: space.xs, flex: 1 }}>
      <Text variant="footnote" tone="secondary">{label}</Text>
      <View style={[styles.box, { backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.border }]}>
        <TextInput
          value={hText}
          onChangeText={(t) => commit(t.replace(/\D/g, '').slice(0, 2), mText, pm)}
          onBlur={() => setDraft(null)}
          keyboardType="number-pad"
          selectTextOnFocus
          maxLength={2}
          accessibilityLabel={`${label} hour`}
          style={[input, { textAlign: 'right' }]}
        />
        <Text variant="title3" tone="tertiary">:</Text>
        <TextInput
          value={mText}
          onChangeText={(t) => commit(hText, t.replace(/\D/g, '').slice(0, 2), pm)}
          onBlur={() => setDraft(null)}
          keyboardType="number-pad"
          selectTextOnFocus
          maxLength={2}
          accessibilityLabel={`${label} minute`}
          style={input}
        />
        <View style={[styles.ampm, { backgroundColor: colors.fill }]}>
          {(['AM', 'PM'] as const).map((k) => {
            const on = (k === 'PM') === pm;
            return (
              <Pressable
                key={k}
                onPress={() => commit(hText, mText, k === 'PM')}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${label} ${k}`}
                style={[styles.ampmItem, on && { backgroundColor: colors.surface }]}
              >
                <Text variant="caption" tone={on ? 'primary' : 'tertiary'} style={{ fontFamily: fonts.semibold }}>{k}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  day: { width: 74, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', gap: 1 },
  box: { flexDirection: 'row', alignItems: 'center', height: 56, borderWidth: 1, borderRadius: radius.md, paddingLeft: space.xs, paddingRight: 6 },
  input: { width: 34, fontSize: 20, padding: 0, fontVariant: ['tabular-nums'], outlineStyle: 'none' } as never,
  ampm: { flexDirection: 'row', marginLeft: 'auto', borderRadius: radius.sm, padding: 2 },
  ampmItem: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 },
  dateBox: { height: 52, borderWidth: 1, borderRadius: radius.md, justifyContent: 'center', paddingHorizontal: space.sm },
  dateInput: { fontSize: 18, padding: 0, textAlign: 'center', fontVariant: ['tabular-nums'], outlineStyle: 'none' } as never,
});

/**
 * A calendar date typed as day / month / year (for expiry dates, which can be
 * years ahead). Value is 'YYYY-MM-DD', or '' when left empty. Uncontrolled
 * after the first render: it reports every complete, valid date.
 */
export function DateField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const { colors } = useTheme();
  const [y0, m0, d0] = value ? value.split('-') : ['', '', ''];
  const [d, setD] = useState(d0 ? String(Number(d0)) : '');
  const [m, setM] = useState(m0 ? String(Number(m0)) : '');
  const [y, setY] = useState(y0 ?? '');
  const emit = (dd: string, mm: string, yy: string) => {
    if (!dd && !mm && !yy) { onChange(''); return; }
    const di = parseInt(dd, 10), mi = parseInt(mm, 10), yi = parseInt(yy, 10);
    if (!(yi >= 2000 && yi <= 2100 && mi >= 1 && mi <= 12 && di >= 1)) return;
    const dt = new Date(yi, mi - 1, di);
    if (dt.getMonth() !== mi - 1) return; // 31 Feb
    onChange(`${yi}-${String(mi).padStart(2, '0')}-${String(di).padStart(2, '0')}`);
  };
  const box = [styles.dateBox, { backgroundColor: colors.surface, borderColor: colors.border }];
  const input = [styles.dateInput, { color: colors.text, fontFamily: fonts.semibold }];
  const field = (v: string, set: (s: string) => void, ph: string, max: number, which: 'd' | 'm' | 'y', flex: number) => (
    <View style={[box, { flex }]}>
      <TextInput
        value={v}
        onChangeText={(t) => {
          const c = t.replace(/\D/g, '').slice(0, max);
          set(c);
          emit(which === 'd' ? c : d, which === 'm' ? c : m, which === 'y' ? c : y);
        }}
        placeholder={ph}
        placeholderTextColor={colors.textTertiary}
        keyboardType="number-pad"
        maxLength={max}
        accessibilityLabel={`${label} ${ph}`}
        style={input}
      />
    </View>
  );
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="footnote" tone="secondary">{label}</Text>
      <View style={{ flexDirection: 'row', gap: space.xs }}>
        {field(d, setD, 'DD', 2, 'd', 1)}
        {field(m, setM, 'MM', 2, 'm', 1)}
        {field(y, setY, 'YYYY', 4, 'y', 1.6)}
      </View>
      {hint ? <Text variant="footnote" tone="secondary">{hint}</Text> : null}
    </View>
  );
}
