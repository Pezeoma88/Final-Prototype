import { Alert } from 'react-native';

// Web only (Prototype 12). react-native-web's Alert.alert does nothing, so
// on the web showcase build every confirmation in the app (Cancel Ride,
// Withdraw, Cancel Seat, Remove Me, …) would silently do nothing. This
// shows them with the browser's own dialogs instead:
//   one button        window.alert, then that button's onPress
//   cancel + action   window.confirm: OK runs the action, Cancel the cancel
// iOS and Android keep their native alerts (webAlert.js does nothing).
export function createWebAlert(win) {
  return function alert(title, message, buttons) {
    const text = [title, message].filter(Boolean).join('\n\n');
    const list = Array.isArray(buttons) && buttons.length > 0 ? buttons : [{ text: 'OK' }];
    if (list.length === 1) {
      win.alert(text);
      list[0].onPress?.();
      return;
    }
    const cancel = list.find((button) => button.style === 'cancel') || list[0];
    const action = [...list].reverse().find((button) => button !== cancel);
    const confirmed = win.confirm(`${text}\n\nOK: ${action.text}\nCancel: ${cancel.text}`);
    (confirmed ? action : cancel).onPress?.();
  };
}

export function installWebAlert() {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    Alert.alert = createWebAlert(window);
  }
}
