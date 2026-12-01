import { Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@react-native-vector-icons/ionicons';
import { createThemedStyles, spacing, typography } from '../theme/theme';

// Fixed colours (not theme tokens) so the banner reads the same in light,
// dark and high-contrast themes: white on dark amber is about 7:1.
const BANNER_BG = '#92400E';
const BANNER_TEXT = '#FFFFFF';

// The showcase-mode indicator (Prototype 12). Shown above every screen,
// including sign-in, whenever the app runs on fictional sample data
// (App.js renders it only when IS_DEMO_MODE is true).
export const DEMO_BANNER_HEADING = 'Showcase Demo';
export const DEMO_BANNER_MESSAGE = 'Explore CarpoolBoard using sample data. No real rides are booked.';

export default function DemoModeBanner() {
  return (
    <SafeAreaProvider style={styles.provider}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.bar}>
        <View
          style={styles.row}
          accessible
          accessibilityRole="header"
          accessibilityLabel={`${DEMO_BANNER_HEADING}. ${DEMO_BANNER_MESSAGE}`}
          testID="demo-mode-banner"
        >
          <Ionicons name="flask-outline" size={18} color={BANNER_TEXT} style={styles.icon} />
          <View style={styles.copy}>
            <Text style={styles.heading}>{DEMO_BANNER_HEADING}</Text>
            <Text style={styles.message}>{DEMO_BANNER_MESSAGE}</Text>
          </View>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = createThemedStyles(() => ({
  // SafeAreaProvider defaults to flex: 1. This must be the longhands, not
  // `flex: 0`: react-native-web passes `flex: 0` through as CSS, which the
  // browser reads as `flex: 0 1 0%`, so (with RNW's min-height: 0 on every
  // View) the banner collapsed to 0px and the board painted over it. Native
  // Yoga and RNW both let these longhands override the default shorthand,
  // so the banner is exactly as tall as its content everywhere.
  provider: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
  },
  bar: {
    backgroundColor: BANNER_BG,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 720,
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  icon: {
    flexShrink: 0,
  },
  // Shrinks and wraps on narrow phones instead of pushing past the edge.
  copy: {
    flexShrink: 1,
  },
  heading: {
    ...typography.label,
    fontWeight: '700',
    color: BANNER_TEXT,
    letterSpacing: 0.2,
  },
  message: {
    ...typography.caption,
    color: BANNER_TEXT,
    marginTop: 2,
  },
}));
