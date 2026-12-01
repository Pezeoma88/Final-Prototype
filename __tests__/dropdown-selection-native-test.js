// Native (iOS/Android) side of the web dropdown fix (Prototype 12). The web
// cases are in dropdown-selection.web-test.js. These check that the fix left
// native behaviour as it was:
//   * KeyboardDismissArea still hides the keyboard when empty space is tapped
//     (HomeScreen and SignInScreen used TouchableWithoutFeedback directly);
//   * SearchableSelect's list gets no web-only mouse handler, and picking a
//     destination still works.

import { Keyboard, ScrollView, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import KeyboardDismissArea from '../components/KeyboardDismissArea';
import SearchableSelect from '../components/SearchableSelect';

jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ name }) => <MockText testID={`icon-${name}`} /> };
});

const OPTIONS = [
  { key: 'love-field', label: 'Dallas Love Field' },
  { key: 'northpark-center', label: 'NorthPark Center' },
];

afterEach(() => jest.restoreAllMocks());

test('DDN-1: tapping empty space inside KeyboardDismissArea dismisses the keyboard', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  await render(
    <KeyboardDismissArea>
      <ScrollView testID="content">
        <Text>Form</Text>
      </ScrollView>
    </KeyboardDismissArea>
  );
  await fireEvent.press(screen.getByTestId('content'));

  expect(dismiss).toHaveBeenCalledTimes(1);
});

test('DDN-2: HomeScreen and SignInScreen still use the tap-to-dismiss wrapper', () => {
  const fs = require('fs');
  const path = require('path');
  for (const file of ['screens/HomeScreen.js', 'screens/SignInScreen.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    expect(source).toMatch(/<KeyboardDismissArea>[\s\S]*<ScrollView[\s\S]*<\/KeyboardDismissArea>/);
    expect(source).not.toMatch(/TouchableWithoutFeedback/);
  }
});

test('DDN-3: picking a destination on native selects it and closes the list', async () => {
  const onSelect = jest.fn();
  await render(
    <SearchableSelect
      label="Where are you going?"
      value=""
      options={OPTIONS}
      onSelect={onSelect}
      onClear={() => {}}
      freeText
      onChangeText={() => {}}
    />
  );
  await fireEvent(screen.getByLabelText('Where are you going?'), 'focus');
  expect(screen.getByRole('button', { name: 'NorthPark Center' })).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: 'NorthPark Center' }));

  expect(onSelect).toHaveBeenCalledWith({ key: 'northpark-center', label: 'NorthPark Center' });
  expect(screen.queryByRole('button', { name: 'Dallas Love Field' })).toBeNull();
});

test('DDN-4: the suggestion list has no web-only mouse handler on native', async () => {
  await render(
    <SearchableSelect label="Pick" value="" options={OPTIONS} onSelect={() => {}} onClear={() => {}} />
  );
  await fireEvent(screen.getByLabelText('Pick'), 'focus');
  const row = screen.getByRole('button', { name: 'NorthPark Center' });

  let node = row.parent;
  while (node) {
    expect(node.props.onMouseDown).toBeUndefined();
    node = node.parent;
  }
});
