import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, type BikeRider } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { space, useTheme } from '@/theme';
import { Avatar, Button, Card, Icon, ListRow, ListSection, NavBar, Segmented, Text, TextField } from '@/ui';

type Mode = 'code' | 'partner';

/** "XXXX-XXXX-XXXX-XXXX" as the rider types. */
const formatRecovery = (s: string) => {
  const raw = s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  return raw.match(/.{1,4}/g)?.join('-') ?? '';
};
const formatInvite = (s: string) => {
  const raw = s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
};
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/**
 * Get an old account back after reinstalling. Either with the recovery code
 * saved from Settings, or by asking the other rider on the bike to approve.
 */
export default function Restore() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('code');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Recovery code
  const [recovery, setRecovery] = useState('');
  const recoveryOk = recovery.replace(/-/g, '').length === 16;

  // Partner approval
  const [invite, setInvite] = useState('');
  const [riders, setRiders] = useState<BikeRider[] | null>(null);
  const [picked, setPicked] = useState<BikeRider | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  const inviteOk = invite.replace(/-/g, '').length === 8;

  const finish = async () => {
    await useBike.getState().boot();
    if (useBike.getState().phase === 'ready') {
      router.replace('/');
      notify('Welcome back', 'Your account is on this phone now, with all your rides and refills.');
    }
  };

  const restoreWithCode = async () => {
    if (!recoveryOk) return;
    setBusy(true); setError(null);
    try {
      await api.recoverAccount(recovery);
      await finish();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const findBike = async () => {
    if (!inviteOk) return;
    setBusy(true); setError(null);
    try {
      const list = await api.bikeRidersForCode(invite);
      if (!list.length) setError('No bike has this invite code. Check it with your partner.');
      setRiders(list.length ? list : null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const ask = async (r: BikeRider) => {
    setPicked(r); setBusy(true); setError(null); setDeclined(false);
    try {
      setRequestId(await api.requestReclaim(invite, r.user_id));
    } catch (e) {
      setError(message(e));
      setPicked(null);
    } finally {
      setBusy(false);
    }
  };

  // While waiting, check every few seconds whether the partner answered.
  useEffect(() => {
    if (!requestId) return;
    let stop = false;
    const timer = setInterval(async () => {
      try {
        if ((await api.reclaimStatus(requestId)) === 'waiting' || stop) return;
        clearInterval(timer);
        // Gone: approved if the old account no longer exists, else declined.
        const list = await api.bikeRidersForCode(invite);
        const old = picked;
        if (old && list.some((x) => x.user_id === old.user_id)) {
          setRequestId(null); setPicked(null); setDeclined(true); setRiders(list);
        } else {
          await finish();
        }
      } catch {
        // Offline for a moment: try again on the next tick.
      }
    }, 4000);
    return () => { stop = true; clearInterval(timer); };
  }, [requestId, invite, picked]);

  const switchMode = (m: Mode) => { setMode(m); setError(null); };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <NavBar title="Restore account" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
        <View style={{ gap: space.xs }}>
          <Text variant="title2">Get your rides back</Text>
          <Text variant="callout" tone="secondary">
            Your rides, refills and payments stay safe on the server. Bring them to this phone with your recovery code, or ask your partner to approve.
          </Text>
        </View>

        {!requestId && (
          <Segmented<Mode>
            options={[{ value: 'code', label: 'Recovery code' }, { value: 'partner', label: 'Ask partner' }]}
            value={mode}
            onChange={switchMode}
          />
        )}

        {mode === 'code' ? (
          <>
            <Card style={{ gap: space.lg }}>
              <TextField
                label="Recovery code"
                placeholder="XXXX-XXXX-XXXX-XXXX"
                value={recovery}
                onChangeText={(t) => setRecovery(formatRecovery(t))}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={19}
                returnKeyType="go"
                onSubmitEditing={restoreWithCode}
                error={error ?? undefined}
                hint="You saved it from Settings → Account backup on your old phone."
                style={{ letterSpacing: 1.5 }}
              />
            </Card>
            <Button label="Restore account" onPress={restoreWithCode} disabled={!recoveryOk} loading={busy} style={{ marginTop: 'auto' }} />
          </>
        ) : requestId && picked ? (
          <Card style={styles.waiting}>
            <ActivityIndicator color={colors.brand} />
            <Text variant="headline" align="center">Waiting for approval</Text>
            <Text variant="callout" tone="secondary" align="center">
              We asked the other rider on {picked.bike_name} to confirm you are {picked.name}. This screen moves on by itself once they approve.
            </Text>
            <Button label="Cancel" variant="plain" size="sm" onPress={() => { setRequestId(null); setPicked(null); }} />
          </Card>
        ) : riders ? (
          <>
            {declined && (
              <Card style={styles.note}>
                <Icon name="close-circle" size={20} color={colors.danger} />
                <Text variant="callout" style={{ flex: 1 }}>Your partner declined. Check with them, then try again.</Text>
              </Card>
            )}
            <ListSection title={`Who were you on ${riders[0].bike_name}?`} footer={error ?? 'Your partner gets a notification and has to approve. Pick only your own name.'}>
              {riders.map((r, i) => (
                <ListRow
                  key={r.user_id}
                  leading={<Avatar initial={r.name.slice(0, 1).toUpperCase()} color={colors.brand} />}
                  title={r.name}
                  subtitle={r.is_owner ? 'Added the bike' : 'Joined with code'}
                  onPress={busy ? undefined : () => ask(r)}
                  chevron
                  last={i === riders.length - 1}
                />
              ))}
            </ListSection>
            <Button label="Use a different code" variant="plain" size="sm" onPress={() => { setRiders(null); setDeclined(false); setError(null); }} />
          </>
        ) : (
          <>
            <Card style={{ gap: space.lg }}>
              <TextField
                label="Bike invite code"
                placeholder="ABCD-1234"
                value={invite}
                onChangeText={(t) => setInvite(formatInvite(t))}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={9}
                returnKeyType="go"
                onSubmitEditing={findBike}
                error={error ?? undefined}
                hint="Your partner finds it in Settings → Riders."
                style={{ letterSpacing: 2 }}
              />
            </Card>
            <Button label="Find my bike" onPress={findBike} disabled={!inviteOk} loading={busy} style={{ marginTop: 'auto' }} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: space.xl, paddingTop: space.md, gap: space.xl },
  waiting: { alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
