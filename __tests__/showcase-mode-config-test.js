// Prototype 12 — showcase mode: fail-closed configuration and isolation.
//
// Covers:
//   SC-1  EXPO_PUBLIC_DEMO_MODE resolution (demo / production / blocked)
//   SC-2  lib/supabase.js picks the right client and never loads the
//         production module outside production mode
//   SC-3  the blocked client refuses everything without using the network
//   SC-4  the demo network guard
//   SC-5  static checks: only lib/supabaseProduction.js may import
//         supabase-js or read the Supabase URL/key; demo code has no URLs
//   SC-6  the export verifier catches production values without printing them
//   SC-7  the Metro showcase rule empties the production module
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FLAG = 'EXPO_PUBLIC_DEMO_MODE';

function withEnv(value, fn) {
  const saved = process.env[FLAG];
  if (value === undefined) delete process.env[FLAG];
  else process.env[FLAG] = value;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env[FLAG];
    else process.env[FLAG] = saved;
  }
}

// Loads lib/supabase.js fresh with a given flag and platform. The
// production module is replaced by a tripwire that records whether it was
// loaded (and would throw if it ever were used by mistake).
function loadClient(flag, os = 'ios') {
  const tripwire = { loaded: false };
  let client;
  withEnv(flag, () => {
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: os } }));
      jest.doMock('../lib/supabaseProduction', () => {
        tripwire.loaded = true;
        return { supabase: { isProductionStub: true } };
      });
      jest.doMock('../lib/demo/networkGuard', () => ({ installDemoNetworkGuard: jest.fn() }));
      client = require('../lib/supabase').supabase;
    });
  });
  return { client, productionLoaded: tripwire.loaded };
}

describe('SC-1: resolveAppMode', () => {
  const { resolveAppMode } = jest.requireActual('../lib/appMode');

  test.each([
    ['true', 'ios', 'demo'],
    ['true', 'android', 'demo'],
    ['true', 'web', 'demo'],
    [undefined, 'ios', 'production'],
    ['', 'android', 'production'],
    ['false', 'ios', 'production'],
  ])('flag %p on %s → %s', (flag, os, mode) => {
    expect(resolveAppMode(flag, os).mode).toBe(mode);
  });

  test.each(['True', 'TRUE', 'yes', '1', ' true', 'true ', 'on', 'demo', 'false '])(
    'unrecognised flag %p is blocked, never production',
    (flag) => {
      expect(resolveAppMode(flag, 'ios')).toEqual({ mode: 'blocked', reason: 'invalid_demo_flag' });
      expect(resolveAppMode(flag, 'web')).toEqual({ mode: 'blocked', reason: 'invalid_demo_flag' });
    }
  );

  test.each([undefined, '', 'false'])('web without demo mode (%p) is blocked', (flag) => {
    expect(resolveAppMode(flag, 'web')).toEqual({ mode: 'blocked', reason: 'web_requires_demo_mode' });
  });

  test('the blocked message names the variable but never echoes a value', () => {
    const { describeBlockedReason } = jest.requireActual('../lib/appMode');
    expect(describeBlockedReason('invalid_demo_flag')).toContain(FLAG);
    expect(describeBlockedReason('web_requires_demo_mode')).toMatch(/sample data/);
  });
});

describe('SC-2: lib/supabase.js chooses the client and fails closed', () => {
  test('demo mode gets the in-memory client and never loads the production module', () => {
    for (const os of ['ios', 'android', 'web']) {
      const { client, productionLoaded } = loadClient('true', os);
      expect(client.isDemo).toBe(true);
      expect(productionLoaded).toBe(false);
    }
  });

  test('production mode on a phone loads the production module', () => {
    const { client, productionLoaded } = loadClient(undefined, 'ios');
    expect(productionLoaded).toBe(true);
    expect(client.isProductionStub).toBe(true);
  });

  test.each(['True', 'yes', '1', ' true'])('invalid flag %p is blocked and never loads production', (flag) => {
    const { client, productionLoaded } = loadClient(flag, 'ios');
    expect(client.isBlocked).toBe(true);
    expect(productionLoaded).toBe(false);
  });

  test('web without the demo flag is blocked and never loads production', () => {
    for (const flag of [undefined, '', 'false']) {
      const { client, productionLoaded } = loadClient(flag, 'web');
      expect(client.isBlocked).toBe(true);
      expect(client.blockedReason).toBe('web_requires_demo_mode');
      expect(productionLoaded).toBe(false);
    }
  });

  test('the production module refuses to start outside production mode', () => {
    withEnv('true', () => {
      jest.isolateModules(() => {
        const createClient = jest.fn();
        jest.doMock('@supabase/supabase-js', () => ({ createClient }));
        jest.doMock('../lib/secureSessionStorage', () => ({ secureSessionStorage: {} }));
        expect(() => jest.requireActual('../lib/supabaseProduction')).toThrow(/outside production mode/);
        expect(createClient).not.toHaveBeenCalled();
      });
    });
  });

  test('the web production stub has no URL, key or client code and always throws', () => {
    const source = fs
      .readFileSync(path.join(ROOT, 'lib/supabaseProduction.web.js'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(source).not.toMatch(/createClient|EXPO_PUBLIC_SUPABASE|https?:\/\/|@supabase/);
    expect(source).toMatch(/^throw new Error/m);
  });
});

describe('SC-3: the blocked client never reaches the network', () => {
  test('every call resolves with an error and fetch is never used', async () => {
    const { createBlockedSupabase } = jest.requireActual('../lib/blockedSupabase');
    const fetchSpy = jest.fn();
    const savedFetch = global.fetch;
    global.fetch = fetchSpy;
    try {
      const client = createBlockedSupabase('invalid_demo_flag');
      const select = await client.from('rides').select('id').eq('id', 'x').order('id');
      expect(select.error.code).toBe('carpoolboard_blocked');
      expect((await client.rpc('submit_my_ride_request', {}).abortSignal(null).retry(false)).error).toBeTruthy();
      expect((await client.auth.signUp({ email: 'a@b.c', password: 'x' })).error).toBeTruthy();
      expect((await client.functions.invoke('username-sign-in', {})).error).toBeTruthy();
      expect((await client.storage.from('avatars').upload('a', null)).error).toBeTruthy();
      expect(client.storage.from('avatars').getPublicUrl('a').data.publicUrl).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      global.fetch = savedFetch;
    }
  });
});

describe('SC-4: demo network guard', () => {
  const { isAllowedDemoUrl, installDemoNetworkGuard } = jest.requireActual('../lib/demo/networkGuard');
  const web = { origin: 'https://carpoolboard-demo.expo.app', isDev: false };

  test.each([
    'https://abcdefghijklmnopqrst.supabase.co/rest/v1/rides',
    'https://abcdefghijklmnopqrst.supabase.co/auth/v1/token',
    'https://abcdefghijklmnopqrst.supabase.co/functions/v1/username-sign-in',
    'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/x.jpg',
    'wss://abcdefghijklmnopqrst.supabase.co/realtime/v1/websocket',
    'https://router.project-osrm.org/route/v1/driving/1,2;3,4',
    'https://u.expo.dev/some-project',
    'https://example.com/anything',
  ])('blocks %s', (url) => {
    expect(isAllowedDemoUrl(url, web)).toBe(false);
    expect(isAllowedDemoUrl(url, { origin: null, isDev: true })).toBe(false);
  });

  test('allows the page’s own files, data: and blob: URLs', () => {
    expect(isAllowedDemoUrl('/_expo/static/js/web/index.js', web)).toBe(true);
    expect(isAllowedDemoUrl('https://carpoolboard-demo.expo.app/assets/font.ttf', web)).toBe(true);
    expect(isAllowedDemoUrl('data:image/png;base64,AAAA', web)).toBe(true);
    expect(isAllowedDemoUrl('blob:https://carpoolboard-demo.expo.app/123', web)).toBe(true);
  });

  test('a Supabase URL is blocked even if it were the page origin', () => {
    expect(isAllowedDemoUrl('https://abcdefghijklmnopqrst.supabase.co/x', { origin: 'https://abcdefghijklmnopqrst.supabase.co', isDev: false })).toBe(false);
  });

  test('the local dev server is allowed only in development', () => {
    expect(isAllowedDemoUrl('http://localhost:8081/status', { origin: null, isDev: true })).toBe(true);
    expect(isAllowedDemoUrl('http://192.168.1.20:8081/status', { origin: null, isDev: true })).toBe(true);
    expect(isAllowedDemoUrl('http://localhost:8081/status', { origin: null, isDev: false })).toBe(false);
  });

  test('installed guard blocks fetch, XHR, WebSocket and EventSource before any request', async () => {
    const realFetch = jest.fn(() => Promise.resolve('sent'));
    const realOpen = jest.fn();
    function FakeXhr() {}
    FakeXhr.prototype.open = realOpen;
    const realWs = jest.fn();
    const realEs = jest.fn();
    const target = { fetch: realFetch, XMLHttpRequest: FakeXhr, WebSocket: realWs, EventSource: realEs };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      installDemoNetworkGuard(target);
      await expect(target.fetch('https://abcdefghijklmnopqrst.supabase.co/rest/v1/rides')).rejects.toThrow(/demo mode/);
      expect(() => new target.XMLHttpRequest().open('GET', 'https://abcdefghijklmnopqrst.supabase.co/x')).toThrow(/demo mode/);
      expect(() => new target.WebSocket('wss://abcdefghijklmnopqrst.supabase.co/realtime')).toThrow(/demo mode/);
      expect(() => new target.EventSource('https://example.com/stream')).toThrow(/demo mode/);
      expect(realFetch).not.toHaveBeenCalled();
      expect(realOpen).not.toHaveBeenCalled();
      expect(realWs).not.toHaveBeenCalled();
      expect(realEs).not.toHaveBeenCalled();
      // The warning names the host only, never the path, query or a key.
      for (const [message] of warn.mock.calls) {
        expect(message).not.toMatch(/rest\/v1|apikey|sb_/);
      }
    } finally {
      warn.mockRestore();
    }
  });
});

describe('SC-5: static isolation checks on the source', () => {
  function sourceFiles() {
    const out = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', '.git', 'dist', 'dist-showcase', '__tests__', 'test-results', 'design-reference', 'supabase', '.expo', 'scripts'].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) out.push(path.relative(ROOT, full));
      }
    };
    walk(ROOT);
    return out;
  }
  const files = sourceFiles();
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

  test('only lib/supabaseProduction.js imports supabase-js', () => {
    const importers = files.filter((f) => /from ['"]@supabase\/|require\(['"]@supabase\//.test(read(f)));
    expect(importers).toEqual(['lib/supabaseProduction.js']);
  });

  test('only lib/supabaseProduction.js reads the Supabase URL or key variables', () => {
    const readers = files.filter((f) => /process\.env\.EXPO_PUBLIC_SUPABASE_/.test(read(f)));
    expect(readers).toEqual(['lib/supabaseProduction.js']);
  });

  test('only lib/supabase.js loads the production module', () => {
    const loaders = files.filter((f) => /supabaseProduction['"]/.test(read(f)) && f !== 'metro.config.js');
    expect(loaders).toEqual(['lib/supabase.js']);
  });

  test('demo code contains no URLs, keys or network calls (except the guard)', () => {
    for (const f of files.filter((name) => name.startsWith('lib/demo/'))) {
      const text = read(f);
      expect({ f, url: /https?:\/\/|wss?:\/\//.test(text) }).toEqual({ f, url: false });
      expect({ f, key: /sb_publishable_|sb_secret_|service_role|eyJhbGciOi|supabase\.co/.test(text) }).toEqual({ f, key: false });
      if (!f.endsWith('networkGuard.js')) {
        expect({ f, net: /\bfetch\(|XMLHttpRequest|WebSocket/.test(text) }).toEqual({ f, net: false });
      }
    }
  });

  test('the web map stand-in makes no network requests', () => {
    expect(read('lib/maps.web.js')).not.toMatch(/https?:\/\/|fetch\(|<Image|uri:/);
  });
});

describe('SC-6: export verifier', () => {
  const { verify } = jest.requireActual('../scripts/verify-showcase-export');
  const FAKE_URL = 'https://zzzzfakeprojectrefzzzz.supabase.co';
  const FAKE_KEY = 'sb_publishable_FAKEFAKEFAKEFAKE1234';

  function makeExport(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-verify-'));
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
    return dir;
  }

  const saved = {};
  beforeEach(() => {
    saved.url = process.env.EXPO_PUBLIC_SUPABASE_URL;
    saved.key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    process.env.EXPO_PUBLIC_SUPABASE_URL = FAKE_URL;
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = FAKE_KEY;
  });
  afterEach(() => {
    for (const [name, value] of [['EXPO_PUBLIC_SUPABASE_URL', saved.url], ['EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const CLEAN = {
    'index.html': '<html></html>',
    '_expo/static/js/web/index.js': 'var h="Showcase Demo";var m="Explore CarpoolBoard using sample data. No real rides are booked.";var b="demo_visitor";',
  };

  test('a clean demo export passes', () => {
    expect(verify(makeExport(CLEAN)).ok).toBe(true);
  });

  test('a minified bundle also passes', () => {
    const minified = { 'index.html': '<html></html>', 'index.js': 'var h="Showcase Demo",m="Explore CarpoolBoard using sample data. No real rides are booked.",b="demo_visitor";' };
    expect(verify(makeExport(minified)).ok).toBe(true);
  });

  test('fails when the banner copy is missing (e.g. the old banner text only)', () => {
    const old = { 'index.html': '<html></html>', 'index.js': 'var a="Demo Mode — Sample Data";var b="demo_visitor";' };
    const { ok, results } = verify(makeExport(old));
    expect(ok).toBe(false);
    expect(results.filter((r) => !r.ok).map((r) => r.label).join(' ')).toMatch(/Demo banner/);
  });

  test('finds the project ref inside a source map, without printing it', () => {
    const dir = makeExport({ ...CLEAN, '_expo/static/js/web/index.js.map': '{"sources":[],"x":"zzzzfakeprojectrefzzzz"}' });
    const { ok, results } = verify(dir);
    expect(ok).toBe(false);
    const failed = results.filter((r) => !r.ok);
    expect(failed.map((r) => r.label).join(' ')).toMatch(/project ref/);
    expect(JSON.stringify(results)).not.toContain('zzzzfakeprojectrefzzzz');
  });

  test('finds the publishable key and generic key shapes, without printing them', () => {
    const dir = makeExport({ ...CLEAN, 'chunk.js': `x="${FAKE_KEY}"` });
    const { ok, results } = verify(dir);
    expect(ok).toBe(false);
    expect(JSON.stringify(results)).not.toContain(FAKE_KEY);
  });

  test('fails when a source map lists the production module or supabase-js', () => {
    const map = JSON.stringify({ version: 3, sections: [{ map: { sources: ['/app/lib/supabaseProduction.js', '/app/node_modules/@supabase/supabase-js/dist/index.mjs'] } }] });
    const { ok, results } = verify(makeExport({ ...CLEAN, '_expo/static/js/web/index.js.map': map }));
    expect(ok).toBe(false);
    expect(results.filter((r) => !r.ok).map((r) => r.label)).toEqual(
      expect.arrayContaining(['Source maps list no lib/supabaseProduction module', 'Source maps list no @supabase/* package'])
    );
  });

  test('fails when the demo markers are missing (a non-showcase build)', () => {
    const { ok } = verify(makeExport({ 'index.html': '<html></html>', 'index.js': 'var x=1;' }));
    expect(ok).toBe(false);
  });
});

describe('SC-7: Metro showcase resolver rule', () => {
  function loadMetroConfig(flag) {
    let config;
    withEnv(flag, () => {
      jest.isolateModules(() => {
        jest.doMock('expo/metro-config', () => ({ getDefaultConfig: () => ({ resolver: {} }) }));
        config = require('../metro.config');
      });
    });
    return config;
  }

  test('with the demo flag, the production module and supabase-js resolve to empty modules', () => {
    const config = loadMetroConfig('true');
    const context = { resolveRequest: jest.fn(() => ({ type: 'sourceFile', filePath: 'x' })) };
    expect(config.resolver.resolveRequest(context, './supabaseProduction', 'web')).toEqual({ type: 'empty' });
    expect(config.resolver.resolveRequest(context, './supabaseProduction', 'ios')).toEqual({ type: 'empty' });
    expect(config.resolver.resolveRequest(context, '@supabase/supabase-js', 'android')).toEqual({ type: 'empty' });
    expect(config.resolver.resolveRequest(context, './demo/demoSupabase', 'web')).toEqual({ type: 'sourceFile', filePath: 'x' });
  });

  test('without the flag, resolution is Expo’s default (production builds unchanged)', () => {
    for (const flag of [undefined, 'false', 'True']) {
      expect(loadMetroConfig(flag).resolver.resolveRequest).toBeUndefined();
    }
  });
});

describe('SC-8: web confirmations use the browser dialogs', () => {
  const { createWebAlert } = jest.requireActual('../lib/webAlert.web');

  function fakeWindow(confirmAnswer) {
    return { alert: jest.fn(), confirm: jest.fn(() => confirmAnswer) };
  }

  test('OK on a cancel + action confirmation runs the action only', () => {
    const win = fakeWindow(true);
    const keep = jest.fn();
    const cancelRide = jest.fn();
    createWebAlert(win)('Cancel this ride?', 'Riders will be told.', [
      { text: 'Keep Ride', style: 'cancel', onPress: keep },
      { text: 'Cancel Ride', style: 'destructive', onPress: cancelRide },
    ]);
    expect(win.confirm.mock.calls[0][0]).toMatch(/Cancel this ride\?[\s\S]*OK: Cancel Ride[\s\S]*Cancel: Keep Ride/);
    expect(cancelRide).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();
  });

  test('Cancel runs the cancel button only', () => {
    const win = fakeWindow(false);
    const keep = jest.fn();
    const withdraw = jest.fn();
    createWebAlert(win)('Withdraw this request?', undefined, [
      { text: 'Keep Request', style: 'cancel', onPress: keep },
      { text: 'Withdraw', style: 'destructive', onPress: withdraw },
    ]);
    expect(withdraw).not.toHaveBeenCalled();
    expect(keep).toHaveBeenCalledTimes(1);
  });

  test('a single-button or button-less alert uses window.alert', () => {
    const win = fakeWindow(true);
    const ok = jest.fn();
    createWebAlert(win)('Photo access is off', 'Allow it in Settings.', [{ text: 'OK', onPress: ok }]);
    createWebAlert(win)("Couldn't remove you", 'Try again.');
    expect(win.alert).toHaveBeenCalledTimes(2);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(win.confirm).not.toHaveBeenCalled();
  });

  test('the native file changes nothing', () => {
    const native = fs.readFileSync(path.join(ROOT, 'lib/webAlert.js'), 'utf8');
    expect(native).toMatch(/export function installWebAlert\(\) \{\}/);
  });
});

describe('SC-9: web departure picker', () => {
  const { parsePickedValue } = jest.requireActual('../lib/dateTimePicker.web');
  const base = new Date(2026, 11, 1, 14, 0, 0, 0); // Dec 1 2026, 2:00 PM local

  test('a picked date changes only the day', () => {
    const picked = parsePickedValue('date', '2026-12-03', base);
    expect([picked.getFullYear(), picked.getMonth(), picked.getDate(), picked.getHours(), picked.getMinutes()]).toEqual([2026, 11, 3, 14, 0]);
  });

  test('a picked time changes only the hour and minute', () => {
    const picked = parsePickedValue('time', '09:35', base);
    expect([picked.getDate(), picked.getHours(), picked.getMinutes(), picked.getSeconds()]).toEqual([1, 9, 35, 0]);
  });

  test.each([['date', ''], ['date', 'not-a-date'], ['time', ''], ['time', '9h']])('%s %p is ignored', (mode, text) => {
    expect(parsePickedValue(mode, text, base)).toBeNull();
  });

  test('the native wrapper is exactly the community picker', () => {
    expect(fs.readFileSync(path.join(ROOT, 'lib/dateTimePicker.js'), 'utf8')).toMatch(
      /export \{ default \} from '@react-native-community\/datetimepicker';/
    );
  });
});
