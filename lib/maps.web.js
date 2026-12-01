import { createContext, forwardRef, useCallback, useContext, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/theme';

// Web stand-in for react-native-maps (Prototype 12), used by the web
// showcase build. react-native-maps doesn't run on web, and loading map
// tiles would mean contacting a tile server, so this draws a simple
// schematic map instead: a gridded panel with pins and route lines placed
// by latitude/longitude. It accepts the same props and ref methods the app
// uses (animateToRegion, fitToCoordinates), so MapScreen and
// PickupMapPreview work unchanged. No network requests are made.

const MapContext = createContext(null);

function project(region, size, coordinate) {
  if (!region || !size.width || !size.height || !coordinate) return null;
  const left = region.longitude - region.longitudeDelta / 2;
  const top = region.latitude + region.latitudeDelta / 2;
  const x = ((coordinate.longitude - left) / region.longitudeDelta) * size.width;
  const y = ((top - coordinate.latitude) / region.latitudeDelta) * size.height;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function regionAround(coordinates, padding = 0.25) {
  const lats = coordinates.map((c) => c.latitude);
  const lngs = coordinates.map((c) => c.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latDelta = Math.max((maxLat - minLat) * (1 + padding * 2), 0.004);
  const lngDelta = Math.max((maxLng - minLng) * (1 + padding * 2), 0.004);
  return { latitude: (minLat + maxLat) / 2, longitude: (minLng + maxLng) / 2, latitudeDelta: latDelta, longitudeDelta: lngDelta };
}

const MapView = forwardRef(function MapView(
  { style, initialRegion, region: controlledRegion, onRegionChangeComplete, onPress, onMapReady, children },
  ref
) {
  const [region, setRegion] = useState(controlledRegion || initialRegion || null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const readyRef = useRef(false);

  const moveTo = useCallback(
    (next) => {
      if (!next) return;
      setRegion(next);
      onRegionChangeComplete?.(next);
    },
    [onRegionChangeComplete]
  );

  useImperativeHandle(
    ref,
    () => ({
      animateToRegion: (next) => moveTo(next),
      fitToCoordinates: (coordinates) => {
        if (Array.isArray(coordinates) && coordinates.length > 0) moveTo(regionAround(coordinates));
      },
    }),
    [moveTo]
  );

  const context = useMemo(() => ({ region, size }), [region, size]);

  return (
    <Pressable
      style={[styles.map, style]}
      accessible={false}
      onPress={() => onPress?.({ nativeEvent: { action: 'press' } })}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize({ width, height });
        if (!readyRef.current) {
          readyRef.current = true;
          onMapReady?.();
        }
      }}
    >
      <View style={styles.grid} pointerEvents="none">
        {[1, 2, 3, 4].map((n) => (
          <View key={`h${n}`} style={[styles.gridLineH, { top: `${n * 20}%` }]} />
        ))}
        {[1, 2, 3, 4].map((n) => (
          <View key={`v${n}`} style={[styles.gridLineV, { left: `${n * 20}%` }]} />
        ))}
      </View>
      <MapContext.Provider value={context}>{children}</MapContext.Provider>
      <Text style={styles.caption} pointerEvents="none">
        Schematic map (web demo)
      </Text>
    </Pressable>
  );
});

export default MapView;

const PIN_SIZE = 18;

export function Marker({ coordinate, pinColor, onPress, accessibilityLabel, title, children, zIndex }) {
  const map = useContext(MapContext);
  const point = map ? project(map.region, map.size, coordinate) : null;
  if (!point) return null;
  const content = children ? (
    children
  ) : (
    <View style={[styles.pin, { backgroundColor: pinColor || colors.primary }]} />
  );
  return (
    <Pressable
      onPress={(event) => {
        event?.stopPropagation?.();
        onPress?.({ nativeEvent: { action: 'marker-press' } });
      }}
      accessibilityRole={onPress ? 'button' : 'image'}
      accessibilityLabel={accessibilityLabel || title}
      style={[styles.markerWrap, { left: point.x, top: point.y, zIndex: (zIndex || 0) + 2 }]}
    >
      <View style={styles.markerCenter}>{content}</View>
    </Pressable>
  );
}

export function Polyline({ coordinates, strokeColor, strokeWidth = 3, lineDashPattern }) {
  const map = useContext(MapContext);
  if (!map || !Array.isArray(coordinates) || coordinates.length < 2) return null;
  const points = coordinates.map((c) => project(map.region, map.size, c)).filter(Boolean);
  const spacing = lineDashPattern ? 14 : 6;
  const dots = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.floor(length / spacing));
    for (let s = 0; s <= steps; s += 1) {
      dots.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
    }
  }
  const dotSize = Math.max(3, strokeWidth);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {dots.map((dot, index) => (
        <View
          key={index}
          style={{
            position: 'absolute',
            left: dot.x - dotSize / 2,
            top: dot.y - dotSize / 2,
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: strokeColor || colors.primary,
            opacity: lineDashPattern ? 0.6 : 0.9,
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  map: {
    overflow: 'hidden',
    backgroundColor: '#E8EEF3',
    cursor: 'default',
  },
  grid: {
    ...StyleSheet.absoluteFillObject,
  },
  gridLineH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(60, 80, 100, 0.12)',
  },
  gridLineV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(60, 80, 100, 0.12)',
  },
  markerWrap: {
    position: 'absolute',
    width: 0,
    height: 0,
    overflow: 'visible',
  },
  markerCenter: {
    position: 'absolute',
    transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
  },
  pin: {
    width: PIN_SIZE,
    height: PIN_SIZE,
    borderRadius: PIN_SIZE / 2,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  caption: {
    position: 'absolute',
    right: 8,
    bottom: 6,
    fontSize: 11,
    color: 'rgba(40, 55, 70, 0.7)',
  },
});
