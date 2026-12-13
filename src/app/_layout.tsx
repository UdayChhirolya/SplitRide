import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Notifications from 'expo-notifications';
import '@/store/share';
import { setupReminders } from '@/notify/reminders';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { startUsageTracking } from '@/lib/usage';
import { setupAlerts } from '@/notify/alerts';
import { setupWidget } from '@/widget/update';
import { useBike } from '@/store/bike';
import { useTheme } from '@/theme';
import { Intro, INTRO_GREEN } from '@/ui/Intro';
import { LockScreen } from '@/ui/LockScreen';
import { Toast } from '@/ui/Toast';
import { UndoBar } from '@/ui/UndoBar';
// Registers the background location task at module scope (required by TaskManager).
import { initTracking } from '@/tracking/tracker';

// Keep the native splash up until the animated intro has drawn the same frame.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const { colors, dark } = useTheme();
  const [loaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, ...Ionicons.font });
  const phase = useBike((s) => s.phase);
  const [introDone, setIntroDone] = useState(false);
  const finishIntro = useCallback(() => setIntroDone(true), []);
  const ready = loaded && phase !== 'booting';

  // The intro normally ends itself in about three seconds. If its animation is
  // cut short (app sent to the background, a slow phone), it must still go:
  // a stuck intro covered the whole app with the green launch screen.
  useEffect(() => {
    if (!ready || introDone) return;
    const t = setTimeout(finishIntro, 4500);
    return () => clearTimeout(t);
  }, [ready, introDone, finishIntro]);

  useEffect(() => {
    useBike.getState().boot().catch(() => undefined);
    setupAlerts();
    setupReminders();
    setupWidget();
    initTracking();
    startUsageTracking();
  }, []);

  // Tapping a notification opens what it is about (a ride, the petrol list…).
  useEffect(() => {
    if (Platform.OS === 'web' || phase !== 'ready') return;
    const go = (r: Notifications.NotificationResponse | null) => {
      const url = r?.notification.request.content.data?.url;
      if (typeof url === 'string' && url.startsWith('/')) router.push(url as never);
    };
    go(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(go);
    return () => sub.remove();
  }, [phase]);

  const intro = !introDone && (
    <View style={{ position: 'absolute', inset: 0 }} pointerEvents="none" onLayout={() => SplashScreen.hide()}>
      <Intro ready={ready} onDone={finishIntro} />
    </View>
  );

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: INTRO_GREEN }}>
        <StatusBar style="light" />
        {intro}
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={introDone ? (dark ? 'light' : 'dark') : 'light'} />
      <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right', fullScreenGestureEnabled: true, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={phase === 'ready'} redirectTo={phase === 'needsBike' ? '/bike-setup' : '/welcome'}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="ride/live" options={{ animation: 'fade_from_bottom', gestureEnabled: false }} />
          <Stack.Screen name="ride/[id]" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="ride/add" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="activity" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="fuel/add" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="profile" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="report" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="trips" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="ride/story" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="explore" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="poster" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="care" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="notes" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="live-links" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="challan" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="expenses/index" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="expenses/add" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="documents/index" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="documents/edit" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="places" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="parking" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="privacy" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="odometer" options={{ animation: 'ios_from_right' }} />
          <Stack.Screen name="file" options={{ animation: 'fade', presentation: 'fullScreenModal' }} />
          <Stack.Screen name="permissions" options={{ animation: 'fade' }} />
          <Stack.Screen name="bikes" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        </Stack.Protected>
        {/* Each guard names where to go when it closes. Without it the router fell
            back to the first open screen, which sent new riders to Restore. */}
        <Stack.Protected guard={phase === 'needsBike'} redirectTo={phase === 'ready' ? '/' : '/welcome'}>
          <Stack.Screen name="bike-setup" options={{ animation: 'ios_from_right' }} />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'ready' || phase === 'needsBike'} redirectTo="/welcome">
          <Stack.Screen name="restore" options={{ animation: 'ios_from_right' }} />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'welcome'} redirectTo={phase === 'needsBike' ? '/bike-setup' : '/'}>
          <Stack.Screen name="welcome" />
        </Stack.Protected>
      </Stack>
      <UndoBar />
      <Toast />
      <LockScreen prompt={introDone} />
      {intro}
    </GestureHandlerRootView>
  );
}
