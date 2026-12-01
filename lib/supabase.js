import { APP_MODE } from './appMode';
import { createBlockedSupabase } from './blockedSupabase';

// The one place CarpoolBoard chooses its backend (Prototype 12). Every
// screen and helper imports `supabase` from here, and gets one of:
//
//   demo        an in-memory stand-in with fictional sample data
//               (lib/demo/demoSupabase.js). It has no URL, no key and no
//               network code, so it can't reach Supabase at all.
//   production  the real Supabase client (lib/supabaseProduction.js), on
//               iOS/Android only.
//   blocked     a client whose every call fails without touching the
//               network (lib/blockedSupabase.js). Used for an invalid demo
//               flag or a web build without demo mode (lib/appMode.js).
//
// The demo test is written out as process.env.EXPO_PUBLIC_DEMO_MODE ===
// 'true' on purpose: Expo inlines the value at build time, and Metro then
// drops the branches that can't run, so a showcase bundle doesn't even
// contain the require of the production module. Web bundles never contain
// it in any case (supabaseProduction.web.js). The checks on APP_MODE are
// the runtime guard behind that.
function chooseClient() {
  if (process.env.EXPO_PUBLIC_DEMO_MODE === 'true') {
    if (APP_MODE.mode !== 'demo') {
      return createBlockedSupabase(APP_MODE.reason || 'mode_mismatch');
    }
    const { createDemoSupabase } = require('./demo/demoSupabase');
    const { installDemoNetworkGuard } = require('./demo/networkGuard');
    installDemoNetworkGuard();
    return createDemoSupabase();
  }
  if (APP_MODE.mode === 'production') {
    return require('./supabaseProduction').supabase;
  }
  return createBlockedSupabase(APP_MODE.reason);
}

export const supabase = chooseClient();
