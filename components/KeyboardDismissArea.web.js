// Web version of KeyboardDismissArea.js: renders its child unchanged.
//
// On react-native-web, TouchableWithoutFeedback's onPress is the DOM `click`
// event, which bubbles from any <input> inside it. Wrapping a form in it made
// every click into a field call Keyboard.dismiss on mouse release, blurring
// the field (and closing SearchableSelect's list) straight away. Browsers
// already blur a field when you click elsewhere, so nothing is needed here.
export default function KeyboardDismissArea({ children }) {
  return children;
}
