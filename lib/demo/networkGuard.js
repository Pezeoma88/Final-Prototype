// Showcase-mode network guard (Prototype 12). Defence in depth only.
//
// The main protection is that showcase mode never creates a Supabase client
// (lib/supabase.js) and its stand-in (demoSupabase.js) has no network code.
// This guard covers everything else: a library, a forgotten call or a
// future change that tries to reach the internet from JavaScript.
//
// While it is installed, fetch, XMLHttpRequest, WebSocket, EventSource and
// navigator.sendBeacon only reach:
//   * the page's own origin on web (the exported app's own files),
//   * data: and blob: URLs (local images, such as a photo picked for the
//     demo profile),
//   * in development only (__DEV__), the local Metro dev server.
// Anything else, and always anything on a Supabase domain, is refused on
// the phone before a request is made.

const SUPABASE_HOST_PATTERN = /(^|\.)supabase\.(co|com|in|net|io)$/i;
const LOCAL_DEV_HOST_PATTERN =
  /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;

const blockedLog = [];

export function getBlockedRequests() {
  return blockedLog.slice();
}

function currentOrigin() {
  try {
    if (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null') {
      return window.location.origin;
    }
  } catch {
    // No usable location (native): there is no own origin.
  }
  return null;
}

function toUrlString(input) {
  if (typeof input === 'string') return input;
  if (input && typeof input.href === 'string') return input.href; // URL
  if (input && typeof input.url === 'string') return input.url; // Request
  return String(input);
}

// Whether showcase mode may open this URL. `options` lets tests set the
// origin and dev flag explicitly.
export function isAllowedDemoUrl(rawUrl, options = {}) {
  const origin = options.origin !== undefined ? options.origin : currentOrigin();
  const isDev = options.isDev !== undefined ? options.isDev : typeof __DEV__ !== 'undefined' && __DEV__;
  const text = toUrlString(rawUrl).trim();
  if (/^(data|blob):/i.test(text)) return true;

  let url;
  try {
    url = origin ? new URL(text, origin) : new URL(text);
  } catch {
    return false;
  }
  if (SUPABASE_HOST_PATTERN.test(url.hostname)) return false;
  if (origin && url.origin === origin) return true;
  if (isDev && LOCAL_DEV_HOST_PATTERN.test(url.hostname)) return true;
  return false;
}

function refuse(url) {
  const text = toUrlString(url);
  let host = '';
  try {
    host = new URL(text, currentOrigin() || undefined).host;
  } catch {
    host = '(unreadable URL)';
  }
  blockedLog.push(host);
  if (typeof console !== 'undefined') {
    console.warn(`CarpoolBoard demo mode blocked a network request to ${host}.`);
  }
  return new Error('Network access is turned off in CarpoolBoard demo mode.');
}

let installed = false;

export function installDemoNetworkGuard(target = globalThis) {
  if (installed && target === globalThis) return;
  if (target === globalThis) installed = true;

  if (typeof target.fetch === 'function') {
    const realFetch = target.fetch.bind(target);
    target.fetch = function guardedFetch(input, init) {
      if (!isAllowedDemoUrl(input)) {
        return Promise.reject(refuse(input));
      }
      return realFetch(input, init);
    };
  }

  const Xhr = target.XMLHttpRequest;
  if (typeof Xhr === 'function' && Xhr.prototype && typeof Xhr.prototype.open === 'function') {
    const realOpen = Xhr.prototype.open;
    Xhr.prototype.open = function guardedOpen(method, url, ...rest) {
      if (!isAllowedDemoUrl(url)) {
        throw refuse(url);
      }
      return realOpen.call(this, method, url, ...rest);
    };
  }

  for (const name of ['WebSocket', 'EventSource']) {
    const RealClass = target[name];
    if (typeof RealClass !== 'function') continue;
    const Guarded = function (url, ...rest) {
      if (!isAllowedDemoUrl(url)) {
        throw refuse(url);
      }
      return new RealClass(url, ...rest);
    };
    Guarded.prototype = RealClass.prototype;
    for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
      if (key in RealClass) Guarded[key] = RealClass[key];
    }
    try {
      target[name] = Guarded;
    } catch {
      // Read-only global on this platform: the other layers still apply.
    }
  }

  const nav = target.navigator;
  if (nav && typeof nav.sendBeacon === 'function') {
    const realBeacon = nav.sendBeacon.bind(nav);
    try {
      nav.sendBeacon = (url, data) => (isAllowedDemoUrl(url) ? realBeacon(url, data) : (refuse(url), false));
    } catch {
      // Read-only on this platform.
    }
  }
}
