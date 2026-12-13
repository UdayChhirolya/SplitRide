import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

/**
 * Many Android phones (Xiaomi, Realme, Oppo, Vivo, Samsung) kill background
 * apps to save battery, which would stop ride tracking. This opens SplitRide's App info
 * page, where the rider can set Battery to Unrestricted.
 */
export async function openBatterySettings() {
  if (Platform.OS !== 'android') return;
  // SplitRide's own App info page, where Battery → Unrestricted lives. (The
  // one-tap "ignore optimisations" dialog needs a permission Google Play
  // restricts, so the app does not ask for it.)
  try {
    await Linking.openSettings();
  } catch {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS).catch(() => undefined);
  }
}
