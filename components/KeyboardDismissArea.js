import { Keyboard, TouchableWithoutFeedback } from 'react-native';

// Tapping empty space around a form hides the on-screen keyboard (iOS and
// Android). Wraps a single child, usually the screen's ScrollView.
//
// The web build uses KeyboardDismissArea.web.js instead, which does nothing:
// there, TouchableWithoutFeedback's onPress fires on the native `click`
// event, which bubbles up from every <input> inside it, so Keyboard.dismiss
// would blur the field the user just clicked into. Browsers already blur a
// field when you click outside it.
export default function KeyboardDismissArea({ children }) {
  return <TouchableWithoutFeedback onPress={Keyboard.dismiss}>{children}</TouchableWithoutFeedback>;
}
