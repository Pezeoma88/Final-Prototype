import { DEMO_VISITOR_EMAIL, DEMO_VISITOR_ID } from './demoData';
import { DemoError, createDemoBackend } from './demoBackend';

// A stand-in for the supabase-js client, for showcase mode (Prototype 12).
//
// It offers the same calls the app makes on the real client (from(), rpc(),
// auth, storage, functions) with the same result shapes ({ data, error,
// status, count }), so screens and helpers work unchanged. Every call is
// answered by the in-memory backend in demoBackend.js.
//
// There is no URL, no key and no network code in this file. It cannot
// contact Supabase or anything else.

const DEMO_LATENCY_MS = 150;

const DEMO_AUTH_MESSAGE = 'Accounts aren’t used in the demo. Tap “Try the demo” instead.';

function toErrorResult(error) {
  if (error instanceof DemoError) {
    return {
      data: null,
      error: { message: error.message, code: error.code, details: null, hint: null },
      status: error.status,
      count: null,
    };
  }
  return {
    data: null,
    error: { message: error?.message || 'Demo error', code: 'demo_error', details: null, hint: null },
    status: 500,
    count: null,
  };
}

const ABORTED = {
  data: null,
  error: { message: 'AbortError: The operation was aborted.', code: '', details: '', hint: '' },
  status: 0,
  count: null,
};

function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve(true);
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }
    signal?.addEventListener?.('abort', onAbort);
  });
}

// PostgREST's or() syntax as the app uses it, e.g.
// "driver_id.in.(a,b),rider_id.eq.c"
export function parseOrFilter(expression) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of expression) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts.map((part) => {
    const [column, op, ...rest] = part.split('.');
    const raw = rest.join('.');
    if (op === 'in') {
      const inner = raw.replace(/^\(/, '').replace(/\)$/, '');
      return { column, op, value: inner === '' ? [] : inner.split(',') };
    }
    return { column, op, value: raw };
  });
}

class DemoQuery {
  constructor(client, table) {
    this.client = client;
    this.signal = null;
    this.q = {
      table,
      action: null,
      columns: '*',
      filters: [],
      orders: [],
      limit: null,
      values: null,
      returning: false,
      returningColumns: '*',
      count: false,
      head: false,
      single: false,
      maybeSingle: false,
    };
  }

  select(columns = '*', options = {}) {
    if (this.q.action === null) {
      this.q.action = 'select';
      this.q.columns = columns;
      this.q.count = options.count === 'exact';
      this.q.head = options.head === true;
    } else {
      this.q.returning = true;
      this.q.returningColumns = columns;
    }
    return this;
  }

  insert(values) {
    this.q.action = 'insert';
    this.q.values = values;
    return this;
  }

  update(values) {
    this.q.action = 'update';
    this.q.values = values;
    return this;
  }

  delete() {
    this.q.action = 'delete';
    return this;
  }

  eq(column, value) {
    this.q.filters.push({ column, op: 'eq', value });
    return this;
  }

  in(column, values) {
    this.q.filters.push({ column, op: 'in', value: Array.from(values) });
    return this;
  }

  gte(column, value) {
    this.q.filters.push({ column, op: 'gte', value });
    return this;
  }

  or(expression) {
    this.q.filters.push({ or: parseOrFilter(expression) });
    return this;
  }

  order(column, { ascending = true } = {}) {
    this.q.orders.push({ column, ascending });
    return this;
  }

  limit(count) {
    this.q.limit = count;
    return this;
  }

  single() {
    this.q.single = true;
    return this;
  }

  maybeSingle() {
    this.q.maybeSingle = true;
    return this;
  }

  abortSignal(signal) {
    this.signal = signal;
    return this;
  }

  retry() {
    return this;
  }

  async execute() {
    const arrived = await wait(this.client.latencyMs, this.signal);
    if (!arrived) return ABORTED;
    try {
      const result = this.client.backend.runQuery(this.q);
      let { data } = result;
      if ((this.q.single || this.q.maybeSingle) && Array.isArray(data)) {
        if (data.length > 1 || (this.q.single && data.length === 0)) {
          return {
            data: null,
            error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116', details: null, hint: null },
            status: 406,
            count: null,
          };
        }
        data = data[0] || null;
      }
      return { data, error: null, status: result.status, count: result.count };
    } catch (error) {
      return toErrorResult(error);
    }
  }

  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected);
  }
}

class DemoRpc {
  constructor(client, name, args) {
    this.client = client;
    this.name = name;
    this.args = args;
    this.signal = null;
  }

  abortSignal(signal) {
    this.signal = signal;
    return this;
  }

  retry() {
    return this;
  }

  async execute() {
    const arrived = await wait(this.client.latencyMs, this.signal);
    if (!arrived) return ABORTED;
    try {
      const { data, status } = this.client.backend.runRpc(this.name, this.args);
      return { data: data === undefined ? null : JSON.parse(JSON.stringify(data)), error: null, status, count: null };
    } catch (error) {
      return toErrorResult(error);
    }
  }

  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected);
  }
}

function demoAuthError() {
  return { name: 'AuthApiError', message: DEMO_AUTH_MESSAGE, code: 'demo_mode', status: 400 };
}

export function createDemoSupabase({ latencyMs = DEMO_LATENCY_MS, backend = createDemoBackend() } = {}) {
  const listeners = new Set();
  const photos = new Map();
  let session = null;

  const client = {
    isDemo: true,
    latencyMs,
    backend,

    from(table) {
      return new DemoQuery(client, table);
    },

    rpc(name, args) {
      return new DemoRpc(client, name, args);
    },

    functions: {
      async invoke() {
        return { data: null, error: { name: 'FunctionsError', message: DEMO_AUTH_MESSAGE } };
      },
    },

    storage: {
      from() {
        return {
          // Only photos picked during this demo, kept as local URIs.
          getPublicUrl(path) {
            return { data: { publicUrl: photos.get(path) || null } };
          },
          async upload(path, _body, options = {}) {
            const me = backend.currentUserId();
            if (!me || !String(path).startsWith(`${me}/`) || !options.localUri) {
              return { data: null, error: { message: 'new row violates row-level security policy', statusCode: '403' } };
            }
            photos.set(path, options.localUri);
            return { data: { path }, error: null };
          },
        };
      },
    },

    auth: {
      onAuthStateChange(callback) {
        listeners.add(callback);
        setTimeout(() => {
          if (listeners.has(callback)) callback('INITIAL_SESSION', session);
        }, 0);
        return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
      },

      // Starts a fresh demo: new copy of the sample data, signed in as the
      // fictional visitor. No credentials are involved.
      async signInDemoVisitor() {
        backend.signIn(DEMO_VISITOR_ID);
        photos.clear();
        session = {
          access_token: 'demo-session',
          refresh_token: 'demo-session',
          token_type: 'bearer',
          expires_in: 3600,
          user: { id: DEMO_VISITOR_ID, email: DEMO_VISITOR_EMAIL },
        };
        listeners.forEach((listener) => listener('SIGNED_IN', session));
        return { data: { session, user: session.user }, error: null };
      },

      async signOut() {
        backend.signOut();
        photos.clear();
        session = null;
        listeners.forEach((listener) => listener('SIGNED_OUT', null));
        return { error: null };
      },

      async getSession() {
        return { data: { session }, error: null };
      },

      // Real-account flows don't exist in the demo.
      async setSession() {
        return { data: { session: null, user: null }, error: demoAuthError() };
      },
      async signUp() {
        return { data: { session: null, user: null }, error: demoAuthError() };
      },
      async verifyOtp() {
        return { data: { session: null, user: null }, error: demoAuthError() };
      },
      async resend() {
        return { data: null, error: demoAuthError() };
      },
      async resetPasswordForEmail() {
        return { data: null, error: demoAuthError() };
      },
      async updateUser() {
        return { data: { user: null }, error: demoAuthError() };
      },
      startAutoRefresh() {},
      stopAutoRefresh() {},
    },
  };
  return client;
}
