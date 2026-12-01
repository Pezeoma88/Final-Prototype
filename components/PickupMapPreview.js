import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView, { Marker } from '../lib/maps';
import { isSamePickup, isValidCoordinate, pickupKey } from '../lib/pickupLocations';
import { colors, createThemedStyles, getColorScheme, radius, spacing, typography } from '../theme/theme';

// How much of the map shows around a single spot: the landmark and the
// buildings right around it. Also the smallest area shown for two spots.
export const PREVIEW_DELTA = 0.0025;

// With two spots, the visible area is this many times the distance between
// them, so both pins sit well inside the edges (a native pin extends about
// 40 points above its spot).
const TWO_POINT_SPAN_FACTOR = 2.6;

function toPoint(spot) {
  if (!spot || !isValidCoordinate(spot.latitude, spot.longitude)) return null;
  return { latitude: spot.latitude, longitude: spot.longitude, label: spot.label };
}

// Which pins the preview draws for a ride, as
// [{ kind: 'pickup' | 'destination' | 'both', latitude, longitude, label }].
// Spots without valid coordinates are left out. When pickup and destination
// are the same spot, one combined pin is drawn instead of two stacked ones.
export function getPreviewMarkers(pickup, destination) {
  const from = toPoint(pickup);
  const to = toPoint(destination);
  if (from && to && isSamePickup(from, to)) {
    return [{ kind: 'both', ...from }];
  }
  const markers = [];
  if (from) markers.push({ kind: 'pickup', ...from });
  if (to) markers.push({ kind: 'destination', ...to });
  return markers;
}

// The map region that shows every marker: centered on one spot, or framing
// both spots with room around them. null when there is nothing to show.
export function getPreviewRegion(markers) {
  if (!markers || markers.length === 0) return null;
  if (markers.length === 1) {
    const [only] = markers;
    return {
      latitude: only.latitude,
      longitude: only.longitude,
      latitudeDelta: PREVIEW_DELTA,
      longitudeDelta: PREVIEW_DELTA,
    };
  }
  const lats = markers.map((m) => m.latitude);
  const lngs = markers.map((m) => m.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * TWO_POINT_SPAN_FACTOR, PREVIEW_DELTA),
    longitudeDelta: Math.max((maxLng - minLng) * TWO_POINT_SPAN_FACTOR, PREVIEW_DELTA),
  };
}

const KIND_TEXT = {
  pickup: 'Pickup',
  destination: 'Destination',
  both: 'Pickup & destination',
};

// Same colors as the Map tab's route view: teal pickup, green destination.
function kindColor(kind) {
  return kind === 'destination' ? colors.success : colors.rider;
}

// Small, static map of a ride for Ride Details: a pin for the pickup spot and
// one for the mapped destination, with a legend underneath naming each pin.
// `pickup` and `destination` are { latitude, longitude, label } or null
// (lib/board.js getRidePickup / getRideDestinationPoint). Spots without valid
// coordinates are skipped; with neither, nothing is drawn. Gestures are off so
// the page's ScrollView keeps scrolling over it; the Map tab is for exploring.
// No route line is drawn here.
//
// The map uses initialRegion, not a controlled region: on iOS a region set
// before the map has its size can be dropped, leaving a wide default view.
// Keying the map by its spots remounts it when either changes, and onMapReady
// re-applies the region in case the first one was missed.
export default function PickupMapPreview({ pickup, destination = null, style }) {
  const mapRef = useRef(null);
  const markers = getPreviewMarkers(pickup, destination);
  const region = getPreviewRegion(markers);

  if (!region) {
    return null;
  }

  const mapKey = markers.map((m) => `${m.kind}:${pickupKey(m)}`).join('|');
  const summary = markers.map((m) => `${KIND_TEXT[m.kind]}: ${m.label}`).join('. ');

  return (
    <View style={[styles.wrap, style]}>
      <View
        style={styles.mapFrame}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Map preview. ${summary}`}
      >
        <MapView
          key={mapKey}
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          initialRegion={region}
          onMapReady={() => mapRef.current?.animateToRegion(region, 0)}
          userInterfaceStyle={getColorScheme()}
          showsUserLocation={false}
          toolbarEnabled={false}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
        >
          {markers.map((m) => (
            <Marker
              key={m.kind}
              coordinate={{ latitude: m.latitude, longitude: m.longitude }}
              pinColor={kindColor(m.kind)}
              title={m.label}
              description={KIND_TEXT[m.kind]}
              accessibilityLabel={`${KIND_TEXT[m.kind]}: ${m.label}`}
              zIndex={m.kind === 'destination' ? 1 : 2}
            />
          ))}
        </MapView>
      </View>
      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {markers.map((m) => (
          <View key={m.kind} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: kindColor(m.kind) }]} />
            <Text style={styles.legendText} numberOfLines={1}>
              <Text style={styles.legendKind}>{KIND_TEXT[m.kind]}</Text>
              {m.label ? ` · ${m.label}` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  wrap: {
    marginTop: spacing.md,
  },
  mapFrame: {
    height: 180,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  legend: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  legendText: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.textMuted,
  },
  legendKind: {
    fontWeight: '600',
    color: colors.text,
  },
}));
