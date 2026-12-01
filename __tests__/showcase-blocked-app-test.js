// Prototype 12 — APP-3: a build with an unrecognised EXPO_PUBLIC_DEMO_MODE
// value fails closed: the real App shows only a configuration error. No
// demo entry, no sign-in form, no board, and no network use.
import { render, screen } from '@testing-library/react-native';

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: jest.fn(() => null),
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('@react-native-community/datetimepicker', () => () => null);
// The library's own Jest mock: providers render their children with fixed insets.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ name }) => <MockText testID={`icon-${name}`} /> };
});
jest.mock('react-native-maps', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View />, Marker: () => null, Polyline: () => null };
});
// If the production module were ever loaded, this test would see it.
const mockProduction = { loaded: false };
jest.mock('../lib/supabaseProduction', () => {
  mockProduction.loaded = true;
  return { supabase: {} };
});

const FLAG = 'EXPO_PUBLIC_DEMO_MODE';
const savedFlag = process.env[FLAG];
process.env[FLAG] = 'True'; // a plausible typo for 'true'
const fetchSpy = jest.fn(() => Promise.reject(new Error('network used')));
const savedFetch = global.fetch;
global.fetch = fetchSpy;
const App = require('../App').default;

afterAll(() => {
  if (savedFlag === undefined) delete process.env[FLAG];
  else process.env[FLAG] = savedFlag;
  global.fetch = savedFetch;
});

test('APP-3: an invalid flag shows only the configuration error', async () => {
  await render(<App />);
  expect(screen.getByText(/CarpoolBoard can't start/)).toBeTruthy();
  expect(screen.getByText(/EXPO_PUBLIC_DEMO_MODE/)).toBeTruthy();
  expect(screen.queryByText('Try the demo')).toBeNull();
  expect(screen.queryByText('Username')).toBeNull();
  expect(screen.queryByText('Showcase Demo')).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(mockProduction.loaded).toBe(false);
});
