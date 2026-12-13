import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBike } from '@/store/bike';
import { radius, space, useTheme } from '@/theme';
import { openBatterySettings } from '@/tracking/battery';
import { requestPermissions, restartTracking } from '@/tracking/tracker';
import { askForAlerts } from '@/notify/alerts';
import { writeLocal } from '@/lib/local';
import { Button, Card, Icon, Text, type IconName } from '@/ui';

type Step = 'location' | 'alerts' | 'battery';

export default function Permissions() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('location');
  const [denied, setDenied] = useState(false);
  const [notAlways, setNotAlways] = useState(false);
  const [busy, setBusy] = useState(false);

  const finish = () => {
    useBike.getState().setPermissionsAsked();
    restartTracking();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const allowLocation = async () => {
    setBusy(true);
    const p = await requestPermissions().catch(() => ({ foreground: false, background: false }));
    setBusy(false);
    if (!p.foreground) { setDenied(true); return; }
    if (!p.background && !notAlways) { setNotAlways(true); return; }
    if (Platform.OS === 'android') setStep('alerts');
    else finish();
  };

  const allowAlerts = async () => {
    setBusy(true);
    await askForAlerts().catch(() => false);
    writeLocal('alertsAsked', true);
    setBusy(false);
    setStep('battery');
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xxl, paddingBottom: insets.bottom + space.xl }]}>
      <View style={[styles.badge, { backgroundColor: colors.brandSoft }]}>
        <Icon name={step === 'location' ? 'location' : step === 'alerts' ? 'notifications' : 'battery-charging'} size={30} color={colors.brand} />
      </View>

      {step === 'location' ? (
        <>
          <View style={{ gap: space.xs }}>
            <Text variant="largeTitle">Measure rides automatically</Text>
            <Text variant="callout" tone="secondary">
              SplitRide collects location data to detect and measure your bike rides, even when the app is closed or not in use. Choose <Text variant="callout" style={{ fontWeight: '700' }}>Allow all the time</Text> when Android asks.
            </Text>
          </View>
          <Card style={{ gap: space.lg }}>
            <Row icon="speedometer-outline" title="Starts at riding speed" body="A ride begins after about 7 seconds above 12 km/h. Walking never counts." />
            <Row icon="lock-closed-outline" title="Location stays with the ride" body="Routes are saved only during a ride. Outside rides, nothing is stored or sent." />
            <Row icon="notifications-outline" title="Always visible" body="A notification shows whenever SplitRide is using your location." />
          </Card>
          {denied && (
            <Card style={{ gap: space.sm }}>
              <Text variant="callout">Location is off for SplitRide. Turn it on in Settings → Apps → SplitRide → Permissions → Location.</Text>
              <Button label="Open settings" variant="secondary" size="md" onPress={() => Linking.openSettings()} />
            </Card>
          )}
          {notAlways && (
            <Card style={{ gap: space.sm }}>
              <Text variant="callout">Auto rides need <Text variant="callout" style={{ fontWeight: '700' }}>Allow all the time</Text>. Open Settings → Permissions → Location and pick it, then come back.</Text>
              <Button label="Open settings" variant="secondary" size="md" onPress={() => Linking.openSettings()} />
            </Card>
          )}
          <View style={{ gap: space.sm, marginTop: 'auto' }}>
            <Button label={notAlways ? 'Continue' : 'Allow location'} icon={notAlways ? undefined : 'location'} onPress={allowLocation} loading={busy} />
            <Button label="Not now" variant="plain" size="md" onPress={() => { useBike.getState().updateSettings({ autoDetect: false }); finish(); }} />
          </View>
        </>
      ) : step === 'alerts' ? (
        <>
          <View style={{ gap: space.xs }}>
            <Text variant="largeTitle">Know what matters</Text>
            <Text variant="callout" tone="secondary">A few short notifications. Nothing else, no ads.</Text>
          </View>
          <Card style={{ gap: space.lg }}>
            <Row icon="flag-outline" title="Your ride is saved" body="When it ends, with its km and time. A ride together goes to both of you." />
            <Row icon="water-outline" title="Petrol added, fuel low" body="When your partner fills up, and when about your pump distance is left." />
            <Row icon="checkmark-done-outline" title="Rides that need your OK" body="When a ride added by hand changes what you pay." />
            <Row icon="battery-dead-outline" title="Low battery" body="So you know if rides may stop being recorded." />
          </Card>
          <View style={{ gap: space.sm, marginTop: 'auto' }}>
            <Button label="Allow notifications" icon="notifications" onPress={allowAlerts} loading={busy} />
            <Button label="Not now" variant="plain" size="md" onPress={() => { writeLocal('alertsAsked', true); setStep('battery'); }} />
          </View>
        </>
      ) : (
        <>
          <View style={{ gap: space.xs }}>
            <Text variant="largeTitle">Keep tracking with the screen off</Text>
            <Text variant="callout" tone="secondary">
              Many phones stop apps in the background to save battery, which would cut rides short. Let SplitRide run unrestricted.
            </Text>
          </View>
          <Card style={{ gap: space.lg }}>
            <Row icon="checkmark-circle-outline" title="Open Battery, choose Unrestricted" body="On the next screen tap App battery usage (or Battery) and pick Unrestricted or Don't optimise." />
            <Row icon="phone-portrait-outline" title="Xiaomi, Realme, Oppo, Vivo" body="Also turn on Autostart for SplitRide in the phone's Security or Battery app." />
          </Card>
          <View style={{ gap: space.sm, marginTop: 'auto' }}>
            <Button label="Open battery settings" icon="battery-charging" onPress={async () => { await openBatterySettings(); finish(); }} />
            <Button label="Skip" variant="plain" size="md" onPress={finish} />
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Row({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <Icon name={icon} size={20} color={colors.brand} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="headline">{title}</Text>
        <Text variant="subhead" tone="secondary">{body}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xl },
  badge: { width: 64, height: 64, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
});
