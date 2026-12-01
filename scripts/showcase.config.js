// Showcase (demo-mode) web export configuration — Prototype 12.
//
// This is the ONLY configuration used for the public showcase web build.
// EAS Build profiles in eas.json do not apply to `npx expo export` or
// `eas deploy`, so the showcase settings live here and are applied by
// scripts/export-showcase.js.
//
// Environment for the export:
//   * .env files are NOT loaded (EXPO_NO_DOTENV=1), so .env.local and the
//     production Supabase URL/key it holds never reach the bundler.
//   * Every inherited EXPO_PUBLIC_* variable and every variable whose name
//     mentions Supabase, secrets or keys is removed first.
//   * Exactly the variables in `env` below are then set.
module.exports = {
  platform: 'web',
  // Kept apart from dist/, which holds other (native) exports.
  outputDir: 'dist-showcase',
  env: {
    EXPO_PUBLIC_DEMO_MODE: 'true',
  },
  // Inherited variables removed before exporting (names, matched
  // case-insensitively). Values are never printed.
  scrubNamePatterns: [/^EXPO_PUBLIC_/i, /SUPABASE/i, /SERVICE_ROLE/i, /SECRET/i, /(^|_)KEY($|_)/i, /TOKEN/i],
};
