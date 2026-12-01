import { Platform } from 'react-native';

// Which backend this build of CarpoolBoard may talk to (Prototype 12).
//
//   'demo'        Showcase mode. EXPO_PUBLIC_DEMO_MODE is exactly 'true'.
//                 Everything runs against fictional, in-memory sample data
//                 on this device (lib/demo/). No Supabase client is created,
//                 and nothing is sent to the production project.
//   'production'  The real Supabase project. Only on iOS/Android, and only
//                 when EXPO_PUBLIC_DEMO_MODE is unset, empty or 'false'.
//   'blocked'     Fail closed. The app shows a configuration error and has
//                 no working backend at all. Used when:
//                   * EXPO_PUBLIC_DEMO_MODE has any other value ('True',
//                     'yes', '1', ' true' ...): a typo in a showcase build
//                     must never quietly become a production build;
//                   * the platform is web and demo mode is not on: web
//                     builds exist only for the public showcase, so a web
//                     build without the demo flag is refused rather than
//                     pointed at production.
//
// EXPO_PUBLIC_* values are inlined at build time and must be written as
// process.env.EXPO_PUBLIC_NAME (dot notation) for Expo to inline them.

export const DEMO_FLAG_NAME = 'EXPO_PUBLIC_DEMO_MODE';

export function resolveAppMode(rawFlag, platformOS) {
  if (rawFlag === 'true') {
    return { mode: 'demo', reason: null };
  }
  const isUnsetOrOff = rawFlag === undefined || rawFlag === null || rawFlag === '' || rawFlag === 'false';
  if (!isUnsetOrOff) {
    return { mode: 'blocked', reason: 'invalid_demo_flag' };
  }
  if (platformOS === 'web') {
    return { mode: 'blocked', reason: 'web_requires_demo_mode' };
  }
  return { mode: 'production', reason: null };
}

// Resolved once, when the app starts.
export const APP_MODE = resolveAppMode(process.env.EXPO_PUBLIC_DEMO_MODE, Platform.OS);
export const IS_DEMO_MODE = APP_MODE.mode === 'demo';
export const IS_BLOCKED_MODE = APP_MODE.mode === 'blocked';

// What the configuration-error screen says. Never includes a variable's
// value, only its name.
export function describeBlockedReason(reason) {
  if (reason === 'web_requires_demo_mode') {
    return (
      'This web build of CarpoolBoard was made without showcase mode. Web builds only run with ' +
      `sample data. Rebuild it with "npm run export:showcase".`
    );
  }
  return (
    `${DEMO_FLAG_NAME} has a value CarpoolBoard doesn't recognise. Set it to exactly "true" for ` +
    'the showcase, or leave it unset for the real app. Nothing was loaded.'
  );
}
