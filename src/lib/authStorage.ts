// Native: a localStorage backed by expo-sqlite keeps the session on the device.
import 'expo-sqlite/localStorage/install';

export const authStorage = globalThis.localStorage;
export const isWeb = false;
