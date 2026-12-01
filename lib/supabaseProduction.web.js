// Web stand-in for lib/supabaseProduction.js (Prototype 12).
//
// Metro picks this file instead of supabaseProduction.js for every web
// bundle. It deliberately has no Supabase URL, key, or createClient call,
// so no web export can contain production credentials, whatever .env files
// or environment variables were present when it was built. Web builds of
// CarpoolBoard only run in showcase (demo) mode; lib/appMode.js blocks
// anything else before this could be reached.
throw new Error('CarpoolBoard: the production backend is not available in web builds.');
