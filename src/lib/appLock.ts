/**
 * Optional fingerprint lock, off by default and kept on this phone only.
 * It hides the app's screens; ride tracking keeps running underneath, so a
 * locked phone never loses a ride.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { AppState, Platform } from 'react-native';
import { create } from 'zustand';
import { readLocalValue, writeLocal } from './local';

/** Back within this long after leaving the app, it stays open. */
const GRACE_MS = 60_000;
const supported = Platform.OS !== 'web';
const startOn = supported && readLocalValue<boolean>('appLock') === true;

type LockState = {
  enabled: boolean;
  locked: boolean;
  /** Shows the fingerprint prompt; true once unlocked. */
  unlock: () => Promise<boolean>;
  /** Turns the lock on (after a fingerprint check) or off. Returns a reason when it cannot. */
  setEnabled: (on: boolean) => Promise<string | null>;
};

let prompting = false;

async function check(promptMessage: string) {
  if (prompting) return false;
  prompting = true;
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', biometricsSecurityLevel: 'weak' });
    return r.success;
  } catch {
    return false;
  } finally {
    prompting = false;
  }
}

export const useAppLock = create<LockState>((set, get) => ({
  enabled: startOn,
  locked: startOn,

  unlock: async () => {
    if (!get().locked) return true;
    const ok = await check('Unlock SplitRide');
    if (ok) set({ locked: false });
    return ok;
  },

  setEnabled: async (on) => {
    if (!on) {
      writeLocal('appLock', null);
      set({ enabled: false, locked: false });
      return null;
    }
    if (!supported) return 'The fingerprint lock works in the Android app.';
    const [hardware, enrolled] = await Promise.all([LocalAuthentication.hasHardwareAsync(), LocalAuthentication.isEnrolledAsync()]);
    if (!hardware) return 'This phone has no fingerprint sensor or face unlock.';
    if (!enrolled) return 'Add a fingerprint or face unlock in your phone’s settings first.';
    if (!(await check('Confirm to turn on the lock'))) return null;
    writeLocal('appLock', true);
    set({ enabled: true });
    return null;
  },
}));

let leftAt: number | null = null;
if (supported) {
  AppState.addEventListener('change', (s) => {
    if (prompting) return; // the fingerprint sheet itself can pause the app
    if (s === 'background') leftAt = Date.now();
    else if (s === 'active' && leftAt !== null) {
      if (useAppLock.getState().enabled && Date.now() - leftAt > GRACE_MS) useAppLock.setState({ locked: true });
      leftAt = null;
    }
  });
}
