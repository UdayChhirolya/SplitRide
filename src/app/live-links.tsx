import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayName } from '@/domain/format';
import { confirm, notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { useLiveLinks, type LiveLink } from '@/store/share';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon, NavBar, Text } from '@/ui';

/**
 * Auto live share: one permanent link per person. Send it once; every ride
 * you start shows on it by itself, and nothing shows between rides.
 */
export default function LiveLinks() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const links = useLiveLinks((s) => s.links);
  const loaded = useLiveLinks((s) => s.loaded);
  const live = useBike((s) => s.mode === 'live');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { useLiveLinks.getState().load().catch(() => undefined); }, []);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const link = await useLiveLinks.getState().add(name.trim());
      setName('');
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      await useLiveLinks.getState().send(link);
    } catch (e) {
      notify('Could not make the link', e instanceof Error ? e.message : 'Check your internet and try again.');
    }
    setBusy(false);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Auto live share" back="Back" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ gap: 4 }}>
          <Text variant="largeTitle">Auto live share</Text>
          <Text variant="subhead" tone="secondary">Send someone a link once. Every time you start a ride, they can see you live on a map, with no tap from you. Works on iPhone too, no app needed.</Text>
        </View>

        <View style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
          <Text variant="headline">Add a person</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceMuted }]}>
            <TextInput value={name} onChangeText={setName} maxLength={30} placeholder="Their name, e.g. Meera" placeholderTextColor={colors.textTertiary}
              onSubmitEditing={add} returnKeyType="send" editable={live} style={[styles.input, { color: colors.text }]} />
            <Pressable onPress={add} disabled={busy || !name.trim()} accessibilityRole="button" accessibilityLabel="Make link and send"
              style={[styles.send, { backgroundColor: name.trim() ? colors.brand : colors.fillStrong }]}>
              {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="arrow-up" size={18} color="#FFFFFF" />}
            </Pressable>
          </View>
          <Text variant="caption" tone="tertiary">Makes their link and opens WhatsApp (or any app) to send it. Up to 5 people.</Text>
        </View>

        {!loaded && links.length === 0 ? <ActivityIndicator color={colors.textTertiary} /> : null}

        {links.length > 0 && (
          <Animated.View layout={LinearTransition} style={[styles.card, { backgroundColor: colors.surface, paddingVertical: space.xs }, elevation(colors, dark)]}>
            {links.map((l, i) => <LinkRow key={l.token} l={l} first={i === 0} />)}
          </Animated.View>
        )}

        <View style={[styles.rules, { backgroundColor: colors.surfaceMuted }]}>
          <Rule icon="radio-outline" text="They see you only while you are on a ride you started. Between rides the page just says you're not riding." />
          <Rule icon="flag-outline" text="When the ride ends at a saved place, their page says “Reached”." />
          <Rule icon="pause-circle-outline" text="Pause a link to share nothing for a while, or delete it for good. During a ride you can also stop it for just that ride." />
          <Rule icon="people-outline" text="They can share where they are to meet up. That is wiped when the ride ends." />
        </View>
      </ScrollView>
    </View>
  );
}

function LinkRow({ l, first }: { l: LiveLink; first: boolean }) {
  const { colors } = useTheme();
  const toggle = (on: boolean) => {
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
    useLiveLinks.getState().setPaused(l.token, !on).catch((e) => notify('Could not change it', e instanceof Error ? e.message : 'Try again.'));
  };
  const remove = () => confirm(`Delete ${l.name}'s link?`, 'Their link stops working for good. You can make a new one later.', 'Delete', () => {
    useLiveLinks.getState().remove(l.token).catch((e) => notify('Could not delete', e instanceof Error ? e.message : 'Try again.'));
  });
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut} style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }]}>
      <View style={[styles.avatar, { backgroundColor: l.paused ? colors.fill : colors.brandSoft }]}>
        <Text variant="headline" color={l.paused ? colors.textSecondary : colors.brand}>{l.name.slice(0, 1).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="callout" numberOfLines={1}>{l.name}</Text>
        <Text variant="caption" tone={l.paused ? 'tertiary' : 'secondary'}>{l.paused ? 'Paused · sees nothing' : `Sees every ride · since ${dayName(l.createdAt).toLowerCase()}`}</Text>
        <View style={styles.actions}>
          <Pressable onPress={() => useLiveLinks.getState().send(l)} hitSlop={6} accessibilityRole="button">
            <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>Send link again</Text>
          </Pressable>
          <Pressable onPress={remove} hitSlop={6} accessibilityRole="button">
            <Text variant="footnote" color={colors.danger} style={{ fontFamily: fonts.semibold }}>Delete</Text>
          </Pressable>
        </View>
      </View>
      <Switch value={!l.paused} onValueChange={toggle} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" accessibilityLabel={`Share rides with ${l.name}`} />
    </Animated.View>
  );
}

function Rule({ icon, text }: { icon: React.ComponentProps<typeof Icon>['name']; text: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <View style={{ marginTop: 2 }}><Icon name={icon} size={16} color={colors.textSecondary} /></View>
      <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, paddingLeft: space.md, paddingRight: 6, height: 50 },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, outlineStyle: 'none' } as never,
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: space.lg, marginTop: 4 },
  rules: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
});
