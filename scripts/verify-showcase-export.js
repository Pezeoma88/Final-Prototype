#!/usr/bin/env node
// Checks a showcase web export for production references — Prototype 12.
//
//   node scripts/verify-showcase-export.js [exportDir]
//
// Fails (exit 1) if any file in the export, including source maps, contains:
//   * the production Supabase URL, host, project ref or publishable key, as
//     found in the local .env files or the current environment;
//   * anything shaped like a Supabase key, secret, service-role token, JWT
//     or project hostname;
//   * the production client module (lib/supabaseProduction.js);
// or if the demo-mode markers are missing.
//
// Values are never printed: findings are reported by label, count and file.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ENV_FILES = ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local'];
const SENSITIVE_NAME = /SUPABASE|SERVICE_ROLE|SECRET|(^|_)KEY($|_)|TOKEN|PASSWORD/i;

function parseEnvFile(file) {
  const out = {};
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

// Production values to search for, each with a label that is safe to print.
function collectForbiddenValues() {
  const sources = [process.env, ...ENV_FILES.map((f) => parseEnvFile(path.join(ROOT, f)))];
  const needles = new Map();
  const add = (label, value) => {
    if (typeof value === 'string' && value.length >= 8 && !needles.has(value)) needles.set(value, label);
  };
  for (const source of sources) {
    for (const [name, value] of Object.entries(source)) {
      if (!SENSITIVE_NAME.test(name) || !value) continue;
      if (/URL/i.test(name)) {
        add(`${name} (full value)`, value);
        try {
          const url = new URL(value);
          add(`${name} (host)`, url.host);
          const ref = url.hostname.split('.')[0];
          if (url.hostname.endsWith('.supabase.co')) add(`${name} (project ref)`, ref);
        } catch {
          // Not a URL; the full value is still searched.
        }
      } else {
        add(`${name} (value)`, value);
      }
    }
  }
  return needles;
}

const PATTERNS = [
  { label: 'Supabase publishable key shape (sb_publishable_…)', regex: /sb_publishable_[A-Za-z0-9_-]{8,}/ },
  { label: 'Supabase secret key shape (sb_secret_…)', regex: /sb_secret_[A-Za-z0-9_-]{8,}/ },
  { label: 'JWT shape (legacy anon/service_role key)', regex: /eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { label: 'Supabase project hostname (<ref>.supabase.co)', regex: /[a-z0-9]{16,24}\.supabase\.(co|in)/ },
  { label: 'Production client module (lib/supabaseProduction.js)', regex: /the production client was loaded outside production mode|Missing Supabase config/ },
  { label: 'supabase-js library code', regex: /supabase-js-(web|react-native|node)|supabase-js\/dist/ },
];

// Module paths recorded in source maps (plain or sectioned).
function sourceMapSources(text) {
  try {
    const map = JSON.parse(text);
    const sections = Array.isArray(map.sections) ? map.sections.map((s) => (s.map && s.map.sources) || []) : [];
    return [].concat(map.sources || [], ...sections);
  } catch {
    return [];
  }
}

const FORBIDDEN_MODULES = [
  { label: 'lib/supabaseProduction module', regex: /lib\/supabaseProduction/ },
  { label: '@supabase/* package', regex: /node_modules\/@supabase\// },
];

// Each marker is plain ASCII, so the minifier writes it unchanged.
const REQUIRED = [
  { label: 'Demo banner heading', texts: ['Showcase Demo'] },
  { label: 'Demo banner message', texts: ['Explore CarpoolBoard using sample data. No real rides are booked.'] },
  { label: 'Demo sample data', texts: ['demo_visitor'] },
];

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function verify(exportDir) {
  const dir = path.resolve(ROOT, exportDir);
  const results = [];
  if (!fs.existsSync(dir)) {
    return { ok: false, results: [{ ok: false, label: `Export folder exists (${exportDir})`, detail: 'missing' }] };
  }
  const files = listFiles(dir);
  const rel = (f) => path.relative(dir, f);
  const contents = files.map((f) => ({ file: f, text: fs.readFileSync(f).toString('latin1') }));
  const utf8 = files.filter((f) => /\.(js|html|map|json|css)$/i.test(f)).map((f) => fs.readFileSync(f, 'utf8'));

  results.push({ ok: files.some((f) => rel(f) === 'index.html'), label: 'index.html present', detail: '' });
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const mapFiles = files.filter((f) => f.endsWith('.map'));
  results.push({ ok: jsFiles.length > 0, label: 'JavaScript bundle present', detail: `${jsFiles.length} .js, ${mapFiles.length} .map, ${files.length} files total` });

  const needles = collectForbiddenValues();
  results.push({ ok: true, label: 'Production values loaded for comparison', detail: `${needles.size} value(s) from env/.env files (not printed)` });
  for (const [value, label] of needles) {
    const hits = contents.filter((c) => c.text.includes(value)).map((c) => rel(c.file));
    results.push({ ok: hits.length === 0, label: `No ${label}`, detail: hits.length ? `found in: ${hits.join(', ')}` : '' });
  }
  for (const { label, regex } of PATTERNS) {
    const hits = contents.filter((c) => regex.test(c.text)).map((c) => rel(c.file));
    results.push({ ok: hits.length === 0, label: `No ${label}`, detail: hits.length ? `found in: ${hits.join(', ')}` : '' });
  }
  const mapSources = mapFiles.flatMap((f) => sourceMapSources(fs.readFileSync(f, 'utf8')));
  if (mapFiles.length > 0) {
    for (const { label, regex } of FORBIDDEN_MODULES) {
      const hits = mapSources.filter((s) => regex.test(s));
      results.push({ ok: hits.length === 0, label: `Source maps list no ${label}`, detail: hits.length ? `${hits.length} module(s)` : `${mapSources.length} modules checked` });
    }
  }
  for (const { label, texts } of REQUIRED) {
    const found = utf8.some((t) => texts.some((text) => t.includes(text)));
    results.push({ ok: found, label: `${label} present`, detail: '' });
  }
  return { ok: results.every((r) => r.ok), results };
}

function main() {
  const exportDir = process.argv[2] || require('./showcase.config').outputDir;
  const { ok, results } = verify(exportDir);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(ok ? `\nShowcase export check PASSED (${exportDir}).` : `\nShowcase export check FAILED (${exportDir}). Do not deploy it.`);
  process.exitCode = ok ? 0 : 1;
  return ok;
}

module.exports = { verify, collectForbiddenValues };

if (require.main === module) {
  main();
}
