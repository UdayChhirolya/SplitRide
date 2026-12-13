import { Alert, Platform } from 'react-native';

/** Yes/no question that also works in the web preview (Alert buttons are a no-op there). */
export function confirm(title: string, message: string, okLabel: string, onOk: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onOk();
    return;
  }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: okLabel, onPress: onOk }]);
}

/** One-button message that also shows in the web preview. */
export function notify(title: string, message: string) {
  if (Platform.OS === 'web') { window.alert(`${title}\n\n${message}`); return; }
  Alert.alert(title, message);
}
