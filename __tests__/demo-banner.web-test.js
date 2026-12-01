// Regression test for the invisible showcase banner on web (Prototype 12).
//
// Bug: DemoModeBanner wrapped itself in a SafeAreaProvider styled
// `flex: 0`. react-native-web passes a numeric `flex` straight through as
// CSS, and the browser reads `flex: 0` as `flex: 0 1 0%` (zero basis, may
// shrink). With RNW's `min-height: 0` on every View, the banner's box
// collapsed to 0px in the demo's column layout and the board, drawn after
// it with an opaque background, covered its text. Native Yoga reads
// `flex: 0` differently, so iOS/Android and the native Jest tests were fine.
//
// Runs in the "web" Jest project (jest-expo/web: real react-native-web +
// jsdom). jsdom has no layout engine, so instead of measuring height this
// checks the CSS that react-native-web actually generates for the banner's
// outer box: it must not be allowed to shrink and must size to its content.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import DemoModeBanner, { DEMO_BANNER_HEADING, DEMO_BANNER_MESSAGE } from '../components/DemoModeBanner';

jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ name }) => <MockText testID={`icon-${name}`} /> };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderBanner() {
  await act(async () => {
    root.render(<DemoModeBanner />);
  });
  // SafeAreaProvider renders its children only after it reads the insets
  // in an effect; let that settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('the banner shows the showcase heading and message', async () => {
  await renderBanner();
  expect(DEMO_BANNER_HEADING).toBe('Showcase Demo');
  expect(DEMO_BANNER_MESSAGE).toBe('Explore CarpoolBoard using sample data. No real rides are booked.');
  expect(container.textContent).toContain('Showcase Demo');
  expect(container.textContent).toContain(DEMO_BANNER_MESSAGE);
  const banner = container.querySelector('[data-testid="demo-mode-banner"]');
  expect(banner).not.toBeNull();
  expect(banner.getAttribute('aria-label')).toBe(`${DEMO_BANNER_HEADING}. ${DEMO_BANNER_MESSAGE}`);
});

test('the banner box sizes to its content instead of collapsing to 0px', async () => {
  await renderBanner();
  // The web SafeAreaProvider doesn't forward testID, so walk up from the
  // banner row: row -> SafeAreaView -> SafeAreaProvider (the outer box).
  const box = container.querySelector('[data-testid="demo-mode-banner"]').parentElement.parentElement;
  expect(box.parentElement).toBe(container);
  const style = window.getComputedStyle(box);
  // The longhands win over SafeAreaProvider's default `flex: 1` shorthand.
  expect(style.flexGrow).toBe('0');
  expect(style.flexShrink).toBe('0');
  expect(style.flexBasis).toBe('auto');
  // And the shorthand that caused the bug is not what's applied.
  expect(style.flex).not.toBe('0');
  expect(style.flex).not.toMatch(/^0 1 0%$/);
});
