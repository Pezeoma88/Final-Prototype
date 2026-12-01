// Metro configuration for CarpoolBoard.
//
// Unchanged from Expo's default, except in showcase builds (Prototype 12):
// when EXPO_PUBLIC_DEMO_MODE is exactly 'true' while bundling, the
// production Supabase module (lib/supabaseProduction.js, the only file that
// imports supabase-js or reads the project URL/key) is replaced by an empty
// module. A showcase bundle, on any platform, then contains no production
// client code at all. Production builds (flag unset) resolve as before.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

if (process.env.EXPO_PUBLIC_DEMO_MODE === 'true') {
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (/(^|\/)supabaseProduction(\.js)?$/.test(moduleName) || moduleName === '@supabase/supabase-js') {
      return { type: 'empty' };
    }
    return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = config;
