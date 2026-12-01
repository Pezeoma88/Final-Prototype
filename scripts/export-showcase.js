#!/usr/bin/env node
// Builds the public showcase web export — Prototype 12.
//
//   npm run export:showcase                 (no source maps; what to deploy)
//   npm run export:showcase -- --source-maps (adds .map files, to check them)
//
// Runs `npx expo export --platform web` with the showcase configuration
// (scripts/showcase.config.js): .env files are not loaded, every inherited
// Supabase/secret/EXPO_PUBLIC_ variable is removed, and only
// EXPO_PUBLIC_DEMO_MODE=true is set. Then scripts/verify-showcase-export.js
// checks the output. If that check fails, the output folder is deleted so a
// bad export can't be deployed by mistake.
//
// Prints variable NAMES only, never values.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('./showcase.config');
const { verify } = require('./verify-showcase-export');

const ROOT = path.resolve(__dirname, '..');
const withSourceMaps = process.argv.includes('--source-maps');
const outIndex = process.argv.indexOf('--output-dir');
const outputDir = outIndex > -1 ? process.argv[outIndex + 1] : config.outputDir;

if (!outputDir || path.resolve(ROOT, outputDir) === path.resolve(ROOT, 'dist') || path.resolve(ROOT, outputDir) === ROOT) {
  console.error('Refusing to export the showcase into dist/ or the project root. Use a separate folder.');
  process.exit(1);
}

const env = {};
const removed = [];
for (const [name, value] of Object.entries(process.env)) {
  if (config.scrubNamePatterns.some((pattern) => pattern.test(name))) {
    removed.push(name);
    continue;
  }
  env[name] = value;
}
env.EXPO_NO_DOTENV = '1';
Object.assign(env, config.env);

console.log(`Showcase export → ${outputDir}`);
console.log(`  .env files: not loaded (EXPO_NO_DOTENV=1)`);
console.log(`  removed inherited variables: ${removed.length ? removed.join(', ') : '(none)'}`);
console.log(`  set: ${Object.keys(config.env).join(', ')}`);
console.log(`  source maps: ${withSourceMaps ? 'yes' : 'no'}\n`);

const args = ['expo', 'export', '--platform', config.platform, '--output-dir', outputDir, '--clear'];
if (withSourceMaps) args.push('--source-maps');
const result = spawnSync('npx', args, { cwd: ROOT, env, stdio: 'inherit' });
if (result.status !== 0) {
  console.error('\nexpo export failed. Nothing to verify.');
  process.exit(result.status || 1);
}

console.log('\nVerifying the export…');
const { ok, results } = verify(outputDir);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? ` — ${r.detail}` : ''}`);
}
if (!ok) {
  fs.rmSync(path.resolve(ROOT, outputDir), { recursive: true, force: true });
  console.error(`\nShowcase export check FAILED. ${outputDir} was deleted. Do not deploy.`);
  process.exit(1);
}
console.log(`\nShowcase export check PASSED. Output: ${outputDir}`);
