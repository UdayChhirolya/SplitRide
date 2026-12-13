import Constants from 'expo-constants';
import { router } from 'expo-router';
import { MAKER } from '@/domain/privacyPolicy';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, TextInput, View } from 'react-native';
import { exportCsv } from '@/lib/exportCsv';
import { alertsAllowed, askForAlerts } from '@/notify/alerts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBikeView } from '@/hooks/useBikeView';
import { api } from '@/lib/api';
import { useAppLock } from '@/lib/appLock';
import { confirm, notify } from '@/lib/confirm';
import { PENDING_PARTNER, useBike } from '@/store/bike';
import { openBatterySettings } from '@/tracking/battery';
import { fonts, space, useAppearance, useTheme, type AppearancePref } from '@/theme';
import { Avatar, Icon, IconTile, ListRow, ListSection, Segmented, Stepper, Text } from '@/ui';

export default function Settings() {
  const { colors } = useTheme();
  const lockOn = useAppLock((s) => s.enabled);
  const [deleting, setDeleting] = useState(false);
  // Deleting needs the word DELETE typed in, so one stray tap can never do it.
  const [delOpen, setDelOpen] = useState(false);
  const [delText, setDelText] = useState('');
  const askDelete = () => { setDelText(''); setDelOpen(true); };
  const doDelete = async () => {
    if (delText.trim().toUpperCase() !== 'DELETE') return;
    setDelOpen(false);
    setDeleting(true);
    try {
      await useBike.getState().deleteAccount();
      router.replace('/');
    } catch (e) {
      setDeleting(false);
      notify('Could not delete', e instanceof Error ? e.message : 'Check your internet and try again.');
    }
  };
  const [editBike, setEditBike] = useState(false);
  const [bikeName, setBikeName] = useState('');
  const [plate, setPlate] = useState('');
  const [savingBike, setSavingBike] = useState(false);
  const openBikeEdit = () => { setBikeName(bike.name); setPlate(bike.plate); setEditBike(true); };
  const saveBike = async () => {
    setSavingBike(true);
    try {
      await useBike.getState().updateBikeInfo(bikeName, plate);
      setEditBike(false);
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Check your internet and try again.');
    }
    setSavingBike(false);
  };
  const toggleLock = async (on: boolean) => {
    const why = await useAppLock.getState().setEnabled(on);
    if (why) notify('Fingerprint lock', why);
  };
  const insets = useSafeAreaInsets();
  const { bike, members, meId, inviteCode, settings, mode, service, ownerId, personName, hasPartner } = useBikeView();
  const isOwner = ownerId === meId;
  const ownerName = ownerId === meId ? 'you' : personName(ownerId);
  const removeRider = (id: string, name: string) =>
    confirm(`Remove ${name}?`, `${name} will lose access to this bike on their phone. Rides, refills and payments stay in the history. They can only come back with a new invite code.`, 'Remove', () => {
      useBike.getState().removeMember(id)
        .then(() => useBike.getState().newInviteCode())
        .catch((e) => notify('Could not remove', e instanceof Error ? e.message : 'Try again.'));
    });
  const newCode = () =>
    confirm('Make a new invite code?', 'The current code will stop working. Anyone already on the bike stays.', 'New code', () => {
      useBike.getState().newInviteCode().catch((e) => notify('Could not change the code', e instanceof Error ? e.message : 'Try again.'));
    });
  const shareInvite = () => Share.share({ message: `Join my bike "${bike.name}" on SplitRide. Invite code: ${inviteCode}` }).catch(() => undefined);
  const update = useBike.getState().updateSettings;
  const appearance = useAppearance((a) => a.pref);
  const [alertsOn, setAlertsOn] = useState(false);
  useEffect(() => { alertsAllowed().then(setAlertsOn).catch(() => undefined); }, []);
  // Account backup: a recovery code brings this account back after a reinstall.
  const [hasBackup, setHasBackup] = useState<boolean | null>(null);
  const [freshCode, setFreshCode] = useState<string | null>(null);
  useEffect(() => { if (mode === 'live') api.hasRecoveryCode().then(setHasBackup).catch(() => undefined); }, [mode]);
  const shareCode = (code: string) =>
    Share.share({ message: `My SplitRide recovery code: ${code}\nKeep it private. It brings back my rides if I reinstall the app.` }).catch(() => undefined);
  const makeCode = async () => {
    try {
      const code = await api.makeRecoveryCode();
      setFreshCode(code);
      setHasBackup(true);
      shareCode(code);
    } catch (e) {
      notify('Could not make a code', e instanceof Error ? e.message : 'Try again.');
    }
  };
  const askMakeCode = () => (hasBackup
    ? confirm('Make a new recovery code?', 'Your old code will stop working. Save the new one somewhere safe.', 'New code', makeCode)
    : makeCode());
  const runExport = (what: 'rides' | 'petrol' | 'expenses') =>
    exportCsv(what, useBike.getState()).catch((e) => notify('Could not export', e instanceof Error ? e.message : 'Try again.'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.nav, { paddingTop: Platform.OS === 'android' ? insets.top + space.xs : space.md }]}>
        <View style={{ width: 60 }} />
        <Text variant="headline">Settings</Text>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} hitSlop={12} accessibilityRole="button" style={{ width: 60, alignItems: 'flex-end' }}>
          <Text variant="callout" tone="brand" style={{ fontFamily: fonts.semibold }}>Done</Text>
        </Pressable>
      </View>
      <Modal visible={delOpen} transparent animationType="fade" onRequestClose={() => setDelOpen(false)} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.surface }]}>
            <View style={[styles.delIcon, { backgroundColor: colors.dangerSoft }]}><Icon name="trash" size={22} color={colors.danger} /></View>
            <Text variant="title3">Delete your account?</Text>
            <Text variant="footnote" tone="secondary">
              {hasPartner
                ? 'Your name, photo, private documents and sign-in are removed. Shared rides and petrol stay with your partner without your name. This cannot be undone.'
                : 'Your account and this bike, with all its rides, refills and payments, are deleted for good. This cannot be undone.'}
            </Text>
            <Text variant="footnote">Type <Text variant="footnote" style={{ fontFamily: fonts.semibold }}>DELETE</Text> to confirm.</Text>
            <TextInput value={delText} onChangeText={setDelText} autoCapitalize="characters" autoCorrect={false} placeholder="DELETE" placeholderTextColor={colors.textTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Pressable onPress={() => setDelOpen(false)} accessibilityRole="button" style={[styles.dialogBtn, { backgroundColor: colors.fill }]}>
                <Text variant="callout" style={{ fontFamily: fonts.semibold }}>Keep account</Text>
              </Pressable>
              <Pressable onPress={doDelete} disabled={delText.trim().toUpperCase() !== 'DELETE'} accessibilityRole="button"
                style={[styles.dialogBtn, { backgroundColor: colors.danger, opacity: delText.trim().toUpperCase() === 'DELETE' ? 1 : 0.35 }]}>
                <Text variant="callout" color="#FFFFFF" style={{ fontFamily: fonts.semibold }}>Delete</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]}>
        <ListSection title="Bike">
          {!editBike ? (
            <ListRow leading={<IconTile icon="bicycle" color={colors.inverse} />} title={bike.name} subtitle={bike.plate || 'No number plate yet'}
              trailing={<Text variant="callout" tone="brand" style={{ fontFamily: fonts.semibold }}>Edit</Text>} onPress={openBikeEdit} last />
          ) : (
            <View style={{ padding: space.md, gap: space.sm }}>
              <Text variant="footnote" tone="secondary">Bike name</Text>
              <TextInput value={bikeName} onChangeText={setBikeName} maxLength={40} placeholder="e.g. Pulsar 180" placeholderTextColor={colors.textTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
              <Text variant="footnote" tone="secondary">Number plate</Text>
              <TextInput value={plate} onChangeText={(t) => setPlate(t.toUpperCase())} maxLength={20} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. UP 16 AB 1234" placeholderTextColor={colors.textTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
              <Text variant="caption" tone="tertiary">Used for the challan check. Your partner sees the change too.</Text>
              <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: 'flex-end' }}>
                <Pressable onPress={() => setEditBike(false)} hitSlop={8} accessibilityRole="button" style={styles.smallBtn}>
                  <Text variant="callout" tone="secondary">Cancel</Text>
                </Pressable>
                <Pressable onPress={saveBike} disabled={savingBike || !bikeName.trim()} accessibilityRole="button" style={[styles.smallBtn, { backgroundColor: colors.brand, opacity: bikeName.trim() ? 1 : 0.5 }]}>
                  {savingBike ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text variant="callout" color="#FFFFFF" style={{ fontFamily: fonts.semibold }}>Save</Text>}
                </Pressable>
              </View>
            </View>
          )}
        </ListSection>

        <ListSection
          title="Riders"
          footer={isOwner
            ? `You created this bike, so only you can remove a rider or change the invite code. All of the bike’s rides and petrol stay with this code.`
            : `Only ${ownerName}, who created this bike, can remove riders or change the invite code.`}
        >
          {members.filter((m) => m.id !== PENDING_PARTNER).map((m) => (
            <ListRow
              key={m.id}
              leading={<Avatar initial={m.initial} photo={m.photo} color={m.id === meId ? colors.rider.me : colors.rider.mate} />}
              title={m.id === meId ? `${m.name} (you)` : m.name}
              subtitle={[m.id === ownerId ? 'Bike owner' : 'Rider', m.id === meId ? 'this phone' : null].filter(Boolean).join(' · ')}
              trailing={isOwner && m.id !== meId ? (
                <Pressable onPress={() => removeRider(m.id, m.name)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${m.name}`}>
                  <Text variant="callout" tone="danger">Remove</Text>
                </Pressable>
              ) : undefined}
            />
          ))}
          <ListRow leading={<IconTile icon="key" color={colors.brand} />} title="Invite code" subtitle="Tap to share" value={inviteCode} onPress={shareInvite} last={!isOwner} />
          {isOwner && <ListRow leading={<IconTile icon="refresh" color={colors.textTertiary} />} title="Make a new code" subtitle="The old code stops working" chevron onPress={newCode} last />}
        </ListSection>

        {mode === 'live' && (
          <ListSection
            title="Account backup"
            footer={freshCode
              ? 'Save this code in your notes or send it to yourself. Anyone with it can open your account, so keep it private. It is shown only now.'
              : 'Deleting the app signs you out. A recovery code brings back all your rides, refills and payments on a new install.'}
          >
            {freshCode && (
              <ListRow
                leading={<IconTile icon="shield-checkmark" color={colors.brand} />}
                title={freshCode}
                subtitle="Tap to save or share"
                trailing={<Icon name="share-outline" size={18} color={colors.brand} />}
                onPress={() => shareCode(freshCode)}
              />
            )}
            <ListRow
              leading={<IconTile icon={hasBackup ? 'shield-checkmark' : 'shield-outline'} color={hasBackup ? colors.brand : colors.warning} />}
              title={hasBackup ? 'Make a new recovery code' : 'Make a recovery code'}
              subtitle={hasBackup ? 'You have one saved' : 'Not set up yet'}
              chevron
              onPress={askMakeCode}
            />
            <ListRow
              leading={<IconTile icon="refresh-circle" color={colors.textTertiary} />}
              title="Restore an old account"
              subtitle="Reinstalled and started fresh by mistake?"
              chevron
              onPress={() => router.push('/restore')}
              last
            />
          </ListSection>
        )}

        <ListSection title="Records" footer="Who added, changed or deleted rides, refills and payments, with the old values and the reason. Exports open in Excel or Google Sheets.">
          <ListRow leading={<IconTile icon="time" color={colors.rider.together} />} title="Change history" chevron onPress={() => router.push('/activity')} />
          <ListRow leading={<IconTile icon="bicycle" color={colors.rider.me} />} title="Export rides" subtitle="CSV spreadsheet" trailing={<Icon name="share-outline" size={18} color={colors.brand} />} onPress={() => runExport('rides')} />
          <ListRow leading={<IconTile icon="water" color={colors.rider.mate} />} title="Export petrol" subtitle="CSV spreadsheet" trailing={<Icon name="share-outline" size={18} color={colors.brand} />} onPress={() => runExport('petrol')} />
          <ListRow leading={<IconTile icon="wallet" color={colors.hand} />} title="Export expenses" subtitle="CSV spreadsheet" trailing={<Icon name="share-outline" size={18} color={colors.brand} />} onPress={() => runExport('expenses')} last />
        </ListSection>

        <ListSection title="Fuel" footer="Mileage changes apply to new rides only. Past rides keep the mileage they were recorded with.">
          <ListRow title="Mileage" trailing={<Stepper value={settings.kmPerLitre} onChange={(v) => update({ kmPerLitre: v })} min={10} max={90} unit="km/L" />} />
          <ListRow title="Tank size" trailing={<Stepper value={settings.tankCapacityL} onChange={(v) => update({ tankCapacityL: v })} step={0.5} min={5} max={25} unit="L" />} />
          <ListRow title="Low fuel alert" subtitle="Set to your nearest pump" trailing={<Stepper value={settings.lowFuelKm} onChange={(v) => update({ lowFuelKm: v })} min={1} max={50} unit="km" />} last />
        </ListSection>

        <ListSection title="Service" footer="Engine oil is usually due every 2,000–3,000 km. Check your bike's manual.">
          <ListRow
            title="Remind every"
            trailing={<Stepper value={service.intervalKm} onChange={(v) => useBike.getState().setService({ intervalKm: v }).catch(() => undefined)} step={500} min={500} max={10000} unit="km" />}
            last
          />
        </ListSection>

        <ListSection title="Appearance" footer="System follows your phone's dark mode setting.">
          <View style={{ padding: space.md }}>
            <Segmented<AppearancePref>
              options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
              value={appearance}
              onChange={(p) => useAppearance.getState().setPref(p)}
            />
          </View>
        </ListSection>

        {Platform.OS !== 'web' && (
          <ListSection title="Privacy" footer="Asks for your fingerprint or face unlock when you open SplitRide after a minute away. Only on this phone. Rides keep recording while it is locked.">
            <ListRow
              title="Fingerprint lock"
              last
              trailing={<Switch value={lockOn} onValueChange={toggleLock} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />}
            />
          </ListSection>
        )}

        <ListSection title="Tracking" footer={`Rides start on their own when the phone moves faster than ${settings.startSpeedKmh} km/h for about 7 seconds, so walking never counts. After each ride you confirm whether it was on the bike, together, or not the bike at all.`}>
          <ListRow
            title="Detect rides automatically"
            trailing={<Switch value={settings.autoDetect} onValueChange={(v) => update({ autoDetect: v })} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />}
          />
          <ListRow title="Start speed" trailing={<Stepper value={settings.startSpeedKmh} onChange={(v) => update({ startSpeedKmh: v })} min={8} max={30} unit="km/h" />} last={mode !== 'live'} />
          {mode === 'live' && <ListRow title="Location permission" subtitle="Needs Allow all the time" chevron onPress={() => router.push('/permissions')} last={Platform.OS !== 'android'} />}
          {mode === 'live' && Platform.OS === 'android' && <ListRow title="Battery optimisation" subtitle="Keep tracking with the screen off" chevron onPress={openBatterySettings} />}
          {mode === 'live' && Platform.OS === 'android' && (
            <ListRow
              title="Notifications"
              subtitle={alertsOn ? 'On · rides, petrol, low fuel, approvals' : 'Off · tap to turn on'}
              chevron
              onPress={async () => { if (!(await askForAlerts())) Linking.openSettings(); setAlertsOn(await alertsAllowed()); }}
              last
            />
          )}
        </ListSection>

        <ListSection
          title="Privacy and account"
          footer={mode === 'live'
            ? hasPartner
              ? 'Deleting removes your name, photo, private documents and sign-in. Rides and petrol you shared stay with your partner as “Former rider”, so their split stays right.'
              : 'Deleting removes your account and this bike with all its rides, refills and payments. It cannot be undone.'
            : undefined}
        >
          <ListRow leading={<IconTile icon="document-text" color={colors.textTertiary} />} title="Privacy policy" chevron onPress={() => router.push('/privacy')} last={mode !== 'live'} />
          {mode === 'live' && (
            <ListRow
              leading={<IconTile icon="trash" color={colors.danger} />}
              title="Delete account"
              titleColor={colors.danger}
              trailing={deleting ? <ActivityIndicator size="small" color={colors.danger} /> : undefined}
              onPress={deleting ? undefined : askDelete}
              last
            />
          )}
        </ListSection>

        <View style={styles.credit}>
          <Text variant="footnote" tone="secondary" align="center">SplitRide {Constants.expoConfig?.version ?? ''}</Text>
          <Text variant="caption" tone="tertiary" align="center">Designed and built by {MAKER}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.md },
  page: { paddingHorizontal: space.lg, gap: space.lg },
  input: { height: 46, borderRadius: 12, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 16 },
  smallBtn: { height: 38, paddingHorizontal: space.md, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: space.lg },
  dialog: { width: '100%', maxWidth: 380, borderRadius: 22, padding: space.lg, gap: space.sm },
  delIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  dialogBtn: { flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  credit: { alignItems: 'center', gap: 2, paddingTop: space.md },
});
