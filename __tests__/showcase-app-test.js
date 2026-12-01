import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
// Prototype 12 — showcase mode, end to end through the real App.
//
//   APP-1  demo build: banner on every screen, "Try the demo" instead of the
//          credential forms, and the sample board after one tap
//   APP-2  a visitor accepts a request on their ride and the seat count
//          drops, with no network use at all
//   (APP-3, the fail-closed screen, is in showcase-blocked-app-test.js)
//
// Real code: App.js, every screen, lib/* and the demo backend. Faked only:
// the icon font, the date picker, react-native-maps (native module), and
// expo-secure-store (in-memory), as in the other screen tests.

const mockStore = new Map();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: jest.fn((key) => (mockStore.has(key) ? mockStore.get(key) : null)),
  getItemAsync: jest.fn(async (key) => (mockStore.has(key) ? mockStore.get(key) : null)),
  setItemAsync: jest.fn(async (key, value) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key) => {
    mockStore.delete(key);
  }),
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
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => `cmid-${Math.random()}`) }), { virtual: true });

const FLAG = 'EXPO_PUBLIC_DEMO_MODE';

// The flag is read when lib/appMode.js is first loaded, so it is set before
// App is required. (The blocked case is in showcase-blocked-app-test.js.)
const savedFlag = process.env[FLAG];
process.env[FLAG] = 'true';
const App = require('../App').default;
// Jest reuses worker processes, so put the flag back for other test files.
afterAll(() => {
  if (savedFlag === undefined) delete process.env[FLAG];
  else process.env[FLAG] = savedFlag;
});

let fetchSpy;
const savedFetch = global.fetch;
beforeEach(async () => {
  // The demo client is one per app run; end the previous test's demo
  // (this is also what resets the data for the next visitor).
  await require('../lib/supabase').supabase.auth.signOut();
  mockStore.clear();
  fetchSpy = jest.fn(() => Promise.reject(new Error('network used')));
  global.fetch = fetchSpy;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = savedFetch;
  console.warn.mockRestore?.();
});

async function startDemo() {
  await render(<App />);
  await screen.findByText('Try the demo', { selector: undefined }, { timeout: 4000 });
  return App;
}

describe('APP-1: the showcase build', () => {
  test('shows the banner and only the demo entry: no credential fields', async () => {
    await startDemo();
    expect(screen.getByText('Showcase Demo')).toBeTruthy();
    expect(screen.getByText('Explore CarpoolBoard using sample data. No real rides are booked.')).toBeTruthy();
    expect(screen.queryByText('Username')).toBeNull();
    expect(screen.queryByText('Password')).toBeNull();
    expect(screen.queryByText(/Forgot password/)).toBeNull();
    expect(screen.queryByText(/Create an account|Sign Up/)).toBeNull();
  });

  test('one tap opens the sample board, still under the banner', async () => {
    await startDemo();
    await fireEvent.press(screen.getByText('Try the demo'));
    expect(await screen.findAllByText(/Jordan Rivera/, {}, { timeout: 5000 })).not.toHaveLength(0);
    expect(screen.getByText('Showcase Demo')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('APP-2: accepting a request updates seat availability', () => {
  test('driver accepts a pending request on the visitor’s ride', async () => {
    await startDemo();
    // Start as a driver so the Requests tab shows incoming requests.
    await fireEvent.press(screen.getByText('Driver'));
    await fireEvent.press(screen.getByText('Try the demo'));
    await screen.findAllByText(/Jordan Rivera/, {}, { timeout: 5000 });

    await fireEvent.press(screen.getByText('Requests'));
    const theo = await screen.findByText('Theo Park', {}, { timeout: 4000 });
    expect(theo).toBeTruthy();
    // Other rides on the (still mounted) Home tab show seat badges too, so
    // compare counts: the visitor's ride moves from "2 seats left" to
    // "1 seat left" (3 seats, Priya already confirmed, then Theo).
    const twoBefore = screen.getAllByText('2 seats left').length;
    const oneBefore = screen.queryAllByText('1 seat left').length;

    const acceptButtons = screen.getAllByText('Accept');
    await fireEvent.press(acceptButtons[0]);
    await waitFor(() => expect(screen.queryAllByText('1 seat left').length).toBeGreaterThan(oneBefore), { timeout: 5000 });
    expect(screen.queryAllByText('2 seats left').length).toBeLessThan(twoBefore);
    expect(screen.getAllByText(/Theo Park/).length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
