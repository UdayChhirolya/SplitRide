import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayName } from '@/domain/format';
import { useBikeView } from '@/hooks/useBikeView';
import { confirm, notify } from '@/lib/confirm';
import { useNotes, type BikeNote } from '@/store/extras';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon, NavBar, Text } from '@/ui';

const QUICK = ['Brake feels loose', 'Horn not working', 'Tyre looks low', 'Chain is noisy', 'Light not working', 'Hard to start'];

/** Bike problems either rider noticed. The other one gets a notification. */
export default function Notes() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { mate, hasPartner, meId, personName } = useBikeView();
  const notes = useNotes((s) => s.notes);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => { useNotes.getState().load().catch(() => undefined).finally(() => setLoaded(true)); }, []);
  const open = notes.filter((n) => !n.doneAt);
  const fixed = notes.filter((n) => n.doneAt).slice(0, 15);

  const add = async (body = text) => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await useNotes.getState().add(body.trim());
      setText('');
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Bike problems" back="Back" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ gap: 4 }}>
          <Text variant="largeTitle">Bike problems</Text>
          <Text variant="subhead" tone="secondary">Noticed something? Note it here{hasPartner ? ` and ${mate.name} gets a notification` : ''}. Tick it once it’s fixed.</Text>
        </View>

        <View style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceMuted }]}>
            <TextInput value={text} onChangeText={setText} maxLength={200} placeholder="What's wrong with the bike?" placeholderTextColor={colors.textTertiary}
              onSubmitEditing={() => add()} returnKeyType="send" style={[styles.input, { color: colors.text }]} />
            <Pressable onPress={() => add()} disabled={busy || !text.trim()} accessibilityRole="button" accessibilityLabel="Add"
              style={[styles.send, { backgroundColor: text.trim() ? colors.brand : colors.fillStrong }]}>
              {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="arrow-up" size={18} color="#FFFFFF" />}
            </Pressable>
          </View>
          <View style={styles.quickRow}>
            {QUICK.map((q) => (
              <Pressable key={q} onPress={() => add(q)} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.quick, { backgroundColor: colors.fill, opacity: pressed ? 0.7 : 1 }]}>
                <Text variant="footnote">{q}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {!loaded && notes.length === 0 ? <ActivityIndicator color={colors.textTertiary} /> : null}
        {loaded && open.length === 0 && (
          <View style={styles.empty}>
            <Icon name="checkmark-circle" size={36} color={colors.brand} />
            <Text variant="headline">Nothing wrong with the bike</Text>
          </View>
        )}

        {open.length > 0 && (
          <Animated.View layout={LinearTransition} style={[styles.card, { backgroundColor: colors.surface, paddingVertical: space.sm }, elevation(colors, dark)]}>
            {open.map((n, i) => <Row key={n.id} n={n} first={i === 0} meId={meId} name={personName} />)}
          </Animated.View>
        )}

        {fixed.length > 0 && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary" style={{ fontFamily: fonts.semibold, paddingHorizontal: space.xs }}>FIXED</Text>
            <View style={[styles.card, { backgroundColor: colors.surface, paddingVertical: space.sm }, elevation(colors, dark)]}>
              {fixed.map((n, i) => <Row key={n.id} n={n} first={i === 0} meId={meId} name={personName} />)}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function Row({ n, first, meId, name }: { n: BikeNote; first: boolean; meId: string; name: (id: string) => string }) {
  const { colors } = useTheme();
  const done = !!n.doneAt;
  const toggle = () => {
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
    useNotes.getState().setDone(n.id, !done).catch((e) => notify('Could not save', e instanceof Error ? e.message : 'Try again.'));
  };
  const who = (id: string | null | undefined) => (!id ? 'Someone' : id === meId ? 'You' : name(id));
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut} style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }]}>
      <Pressable onPress={toggle} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={n.body}
        style={[styles.check, { borderColor: done ? colors.brand : colors.fillStrong, backgroundColor: done ? colors.brand : 'transparent' }]}>
        {done && <Icon name="checkmark" size={14} color="#FFFFFF" />}
      </Pressable>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="callout" tone={done ? 'tertiary' : 'primary'} style={done ? { textDecorationLine: 'line-through' } : undefined}>{n.body}</Text>
        <Text variant="caption" tone="tertiary">
          {who(n.by)} · {dayName(n.at)}{done ? ` · fixed by ${who(n.doneBy).toLowerCase() === 'you' ? 'you' : who(n.doneBy)} ${dayName(n.doneAt!).toLowerCase()}` : ''}
        </Text>
      </View>
      {n.by === meId && (
        <Pressable onPress={() => confirm('Delete this note?', n.body, 'Delete', () => { useNotes.getState().remove(n.id).catch(() => undefined); })} hitSlop={8} accessibilityRole="button" accessibilityLabel="Delete note">
          <Icon name="trash-outline" size={17} color={colors.textTertiary} />
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, paddingLeft: space.md, paddingRight: 6, height: 50 },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, outlineStyle: 'none' } as never,
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quick: { paddingHorizontal: 12, height: 32, borderRadius: 16, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
