/**
 * Light / dark / follow the phone. Saved on this device only.
 * On Android and iOS the choice is also handed to the OS, so system pieces
 * (alerts, keyboards, pickers) match the app.
 */
import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import { readLocalValue, writeLocal } from '@/lib/local';

export type AppearancePref = 'system' | 'light' | 'dark';

const apply = (pref: AppearancePref) => {
  if (Platform.OS === 'web') return;
  try {
    Appearance.setColorScheme(pref === 'system' ? 'unspecified' : pref);
  } catch {
    // older runtimes without an override; useTheme still follows the choice
  }
};

const saved = readLocalValue<AppearancePref>('appearance');
const initial: AppearancePref = saved === 'light' || saved === 'dark' ? saved : 'system';
apply(initial);

export const useAppearance = create<{ pref: AppearancePref; setPref: (p: AppearancePref) => void }>((set) => ({
  pref: initial,
  setPref: (pref) => {
    apply(pref);
    writeLocal('appearance', pref);
    set({ pref });
  },
}));
