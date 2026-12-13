import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBike } from '@/store/bike';
import { radius, space, useTheme } from '@/theme';
import { Button, Card, Icon, IconButton, Text, TextField, type IconName } from '@/ui';

type Mode = 'choose' | 'new' | 'join';

const CHOICES: { mode: Exclude<Mode, 'choose'>; icon: IconName; title: string; body: string }[] = [
  { mode: 'new', icon: 'bicycle', title: 'Create a bike', body: 'Add your bike and start tracking. Ride solo, or invite a partner any time.' },
  { mode: 'join', icon: 'people', title: 'Join with a code', body: 'Your partner already added the bike? Enter the 8-character code they share.' },
];

export default function BikeSetup() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const name = useBike((s) => s.members[0].name);
  const [mode, setMode] = useState<Mode>('choose');
  const [code, setCode] = useState('');
  const [bikeName, setBikeName] = useState('');
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const formatted = normalized.length > 4 ? `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}` : normalized;
  const canGo = mode === 'join' ? normalized.length === 8 : mode === 'new' && bikeName.trim().length >= 2;

  const pick = (m: Mode) => { setMode(m); setError(null); };

  // Android back from a form returns to the two choices instead of leaving the app.
  useEffect(() => {
    if (mode === 'choose') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { pick('choose'); return true; });
    return () => sub.remove();
  }, [mode]);

  const go = async () => {
    if (!canGo || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'join') await useBike.getState().joinBike(formatted);
      else await useBike.getState().createBike(bikeName, plate);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  const restore = (
    <Pressable
      onPress={() => router.push('/restore')}
      hitSlop={12}
      accessibilityRole="link"
      accessibilityLabel="Restore an account"
      accessibilityHint="Brings back your old rides after reinstalling the app"
      style={({ pressed }) => [styles.restore, { backgroundColor: colors.fill, opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name="refresh" size={14} color={colors.textSecondary} />
      <Text variant="footnote" tone="secondary" style={{ fontFamily: 'Inter_500Medium' }}>Restore</Text>
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.topBar, { paddingTop: insets.top + space.xs }]}>
        {mode === 'choose' ? <View style={{ width: 40 }} /> : <IconButton icon="chevron-back" label="Back" onPress={() => pick('choose')} />}
        {restore}
      </View>

      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
        {mode === 'choose' ? (
          <>
            <View style={{ gap: space.xs }}>
              <Text variant="subhead" tone="secondary">Hi {name}</Text>
              <Text variant="largeTitle">Let’s set up your bike</Text>
              <Text variant="callout" tone="secondary">Start fresh with your own bike, or join the bike a partner already added.</Text>
            </View>

            <View style={{ gap: space.md }}>
              {CHOICES.map((c, i) => (
                <Card key={c.mode} onPress={() => pick(c.mode)} style={styles.choice}>
                  <View style={[styles.choiceIcon, { backgroundColor: i === 0 ? colors.brand : colors.brandSoft }]}>
                    <Icon name={c.icon} size={24} color={i === 0 ? colors.onBrand : colors.brand} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="headline">{c.title}</Text>
                    <Text variant="subhead" tone="secondary">{c.body}</Text>
                  </View>
                  <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
                </Card>
              ))}
            </View>

            <View style={[styles.note, { marginTop: 'auto' }]}>
              <Icon name="lock-closed" size={14} color={colors.textTertiary} />
              <Text variant="footnote" tone="tertiary" style={{ flex: 1 }}>Free to use. Your rides stay private to you and your bike partner.</Text>
            </View>
          </>
        ) : (
          <>
            <View style={{ gap: space.xs }}>
              <Text variant="largeTitle">{mode === 'new' ? 'Create a bike' : 'Join with a code'}</Text>
              <Text variant="callout" tone="secondary">
                {mode === 'new'
                  ? 'Give your bike a name. You can invite a partner later from Settings.'
                  : 'Ask your partner for the invite code. They find it in Settings → Riders.'}
              </Text>
            </View>

            <Card style={{ gap: space.lg }}>
              {mode === 'join' ? (
                <TextField
                  label="Invite code"
                  placeholder="ABCD-1234"
                  value={formatted}
                  onChangeText={setCode}
                  autoCapitalize="characters"
                  autoFocus
                  maxLength={9}
                  returnKeyType="go"
                  onSubmitEditing={go}
                  error={error ?? undefined}
                  style={{ letterSpacing: 2 }}
                />
              ) : (
                <>
                  <TextField label="Bike name" placeholder="e.g. Pulsar 150" value={bikeName} onChangeText={setBikeName} autoCapitalize="words" autoFocus maxLength={40} />
                  <TextField
                    label="Number plate (optional)"
                    placeholder="DL 5S AB 1234"
                    value={plate}
                    onChangeText={setPlate}
                    autoCapitalize="characters"
                    maxLength={20}
                    returnKeyType="go"
                    onSubmitEditing={go}
                    error={error ?? undefined}
                  />
                </>
              )}
            </Card>

            <View style={{ marginTop: 'auto' }}>
              <Button label={mode === 'join' ? 'Join bike' : 'Create bike'} onPress={go} disabled={!canGo} loading={busy} />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.xs },
  restore: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.sm, height: 32, borderRadius: radius.pill },
  page: { flexGrow: 1, paddingHorizontal: space.xl, paddingTop: space.md, gap: space.xl },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  choiceIcon: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
