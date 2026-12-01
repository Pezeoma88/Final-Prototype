// Web showcase check for the Ride Details map preview (Showcase Fix 2).
//
// Real code under test: components/PickupMapPreview.js drawn by the
// schematic web map in lib/maps.web.js (no tiles, no network), rendered with
// real react-native-web into jsdom. jsdom has no layout engine, so the test
// gives every element a fixed offset size and stands in a ResizeObserver that
// reports it once, which is how react-native-web delivers onLayout. Checks
// that both pins are drawn and land inside the map at desktop and phone
// widths.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import PickupMapPreview from '../components/PickupMapPreview';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PICKUP = { latitude: 32.8412, longitude: -96.7845, label: 'Dallas Hall' };
const DEST = { latitude: 32.7767, longitude: -96.797, label: 'Downtown Dallas' };
const HEIGHT = 180;

let layoutSize = { width: 0, height: HEIGHT };
const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
const originalObserver = window.ResizeObserver;

beforeAll(() => {
  // react-native-web measures onLayout sizes with offsetWidth/offsetHeight.
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => layoutSize.width });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => layoutSize.height });
  window.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(target) {
      setTimeout(() => this.callback([{ target }]), 0);
    }
    unobserve() {}
    disconnect() {}
  };
});
afterAll(() => {
  if (originalWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalWidth);
  if (originalHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalHeight);
  window.ResizeObserver = originalObserver;
});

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

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function pinPosition(label) {
  const pin = container.querySelector(`[aria-label="${label}"]`);
  expect(pin).not.toBeNull();
  return { x: parseFloat(pin.style.left), y: parseFloat(pin.style.top) };
}

describe.each([
  ['desktop', 640],
  ['phone (375 wide screen, 20px gutters)', 335],
])('%s layout', (_name, width) => {
  test('both pins are drawn inside the map viewport and the legend names them', async () => {
    layoutSize = { width, height: HEIGHT };
    await act(async () => {
      root.render(<PickupMapPreview pickup={PICKUP} destination={DEST} />);
    });
    await settle();

    expect(container.textContent).toContain('Schematic map (web demo)');
    expect(container.textContent).toContain('Pickup · Dallas Hall');
    expect(container.textContent).toContain('Destination · Downtown Dallas');

    const pickup = pinPosition('Pickup: Dallas Hall');
    const dest = pinPosition('Destination: Downtown Dallas');
    for (const p of [pickup, dest]) {
      expect(p.x).toBeGreaterThan(20);
      expect(p.x).toBeLessThan(width - 20);
      expect(p.y).toBeGreaterThan(20);
      expect(p.y).toBeLessThan(HEIGHT - 20);
    }
    // Clearly two separate pins, not stacked.
    expect(Math.hypot(pickup.x - dest.x, pickup.y - dest.y)).toBeGreaterThan(60);
  });
});
