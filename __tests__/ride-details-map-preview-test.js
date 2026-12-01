// Automated tests for the Ride Details map preview (Showcase Fix 2).
// Real code under test: components/PickupMapPreview.js.
// Faked: react-native-maps (a native map can't run in Jest).

import { render, screen } from '@testing-library/react-native';
import PickupMapPreview, { getPreviewMarkers, getPreviewRegion } from '../components/PickupMapPreview';
import { colors } from '../theme/theme';

let mockMarkers = [];
let mockMapProps = null;
const mockMap = { animateToRegion: jest.fn(), fitToCoordinates: jest.fn() };

jest.mock('react-native-maps', () => {
  const React = require('react');
  const { View } = require('react-native');
  function MapView({ ref, children, ...props }) {
    mockMapProps = props;
    React.useImperativeHandle(ref, () => mockMap);
    return <View testID="fake-map">{children}</View>;
  }
  function Marker(props) {
    mockMarkers.push(props);
    return null;
  }
  function Polyline() {
    return null;
  }
  return { __esModule: true, default: MapView, Marker, Polyline };
});

const PICKUP = { latitude: 32.8412, longitude: -96.7845, label: 'Dallas Hall' };
const DEST = { latitude: 32.7767, longitude: -96.797, label: 'Downtown Dallas' };

beforeEach(() => {
  mockMarkers = [];
  mockMapProps = null;
  jest.clearAllMocks();
});

function inside(region, point) {
  return (
    Math.abs(point.latitude - region.latitude) < region.latitudeDelta / 2 &&
    Math.abs(point.longitude - region.longitude) < region.longitudeDelta / 2
  );
}

test('draws distinct pickup and destination pins when both have coordinates', async () => {
  await render(<PickupMapPreview pickup={PICKUP} destination={DEST} />);
  expect(mockMarkers).toHaveLength(2);
  const [pickupPin, destPin] = mockMarkers;
  expect(pickupPin.coordinate).toEqual({ latitude: PICKUP.latitude, longitude: PICKUP.longitude });
  expect(pickupPin.description).toBe('Pickup');
  expect(pickupPin.pinColor).toBe(colors.rider);
  expect(destPin.coordinate).toEqual({ latitude: DEST.latitude, longitude: DEST.longitude });
  expect(destPin.description).toBe('Destination');
  expect(destPin.pinColor).toBe(colors.success);
  expect(pickupPin.pinColor).not.toBe(destPin.pinColor);
  // Visible legend labels both pins.
  expect(screen.getByText('Pickup', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByText('Destination', { includeHiddenElements: true })).toBeTruthy();
  // Map accessibility label names both spots.
  expect(screen.getByLabelText('Map preview. Pickup: Dallas Hall. Destination: Downtown Dallas')).toBeTruthy();
});

test('the initial region frames both spots with room to spare', async () => {
  await render(<PickupMapPreview pickup={PICKUP} destination={DEST} />);
  const region = mockMapProps.initialRegion;
  expect(inside(region, PICKUP)).toBe(true);
  expect(inside(region, DEST)).toBe(true);
  // Each spot stays at least 25% of the span away from the edge.
  expect(region.latitudeDelta).toBeGreaterThanOrEqual(Math.abs(PICKUP.latitude - DEST.latitude) * 2);
  expect(region.longitudeDelta).toBeGreaterThanOrEqual(Math.abs(PICKUP.longitude - DEST.longitude) * 2);
  // onMapReady re-applies the same region.
  mockMapProps.onMapReady();
  expect(mockMap.animateToRegion).toHaveBeenCalledWith(region, 0);
});

test('only the pickup pin when the destination has no map location', async () => {
  await render(<PickupMapPreview pickup={PICKUP} destination={null} />);
  expect(mockMarkers).toHaveLength(1);
  expect(mockMarkers[0].description).toBe('Pickup');
  expect(mockMapProps.initialRegion).toEqual({
    latitude: PICKUP.latitude,
    longitude: PICKUP.longitude,
    latitudeDelta: 0.0025,
    longitudeDelta: 0.0025,
  });
  expect(screen.queryByText('Destination', { includeHiddenElements: true })).toBeNull();
});

test('only the destination pin when the pickup coordinates are invalid', async () => {
  await render(<PickupMapPreview pickup={{ latitude: NaN, longitude: 200, label: 'Bad' }} destination={DEST} />);
  expect(mockMarkers).toHaveLength(1);
  expect(mockMarkers[0].description).toBe('Destination');
});

test('one combined pin when pickup and destination are the same spot', async () => {
  await render(<PickupMapPreview pickup={PICKUP} destination={{ ...PICKUP, label: 'Dallas Hall lawn' }} />);
  expect(mockMarkers).toHaveLength(1);
  expect(mockMarkers[0].description).toBe('Pickup & destination');
  expect(screen.getByText('Pickup & destination', { includeHiddenElements: true })).toBeTruthy();
});

test('renders nothing without any valid coordinates', async () => {
  await render(<PickupMapPreview pickup={null} destination={{ latitude: null, longitude: null, label: 'x' }} />);
  expect(screen.queryByTestId('fake-map')).toBeNull();
});

test('pickup-only callers (no destination prop) keep working', async () => {
  await render(<PickupMapPreview pickup={PICKUP} />);
  expect(mockMarkers).toHaveLength(1);
});

test('helpers: very close but distinct spots get at least the single-spot zoom', async () => {
  const near = { latitude: PICKUP.latitude + 0.0001, longitude: PICKUP.longitude, label: 'Near' };
  const markers = getPreviewMarkers(PICKUP, near);
  expect(markers.map((m) => m.kind)).toEqual(['pickup', 'destination']);
  const region = getPreviewRegion(markers);
  expect(region.latitudeDelta).toBeGreaterThanOrEqual(0.0025);
  expect(region.longitudeDelta).toBeGreaterThanOrEqual(0.0025);
  expect(getPreviewRegion([])).toBeNull();
});
