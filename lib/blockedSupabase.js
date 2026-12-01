// A Supabase-shaped client that refuses everything (Prototype 12).
//
// Used when lib/appMode.js decides the build must fail closed: an invalid
// EXPO_PUBLIC_DEMO_MODE value, or a web build without showcase mode. The app
// shows a configuration error screen instead of its normal screens, and
// anything that still calls the backend gets an error here. Nothing in this
// file can make a network request.

const BLOCKED_MESSAGE = 'CarpoolBoard is not configured to use a backend in this build.';

function blockedError() {
  return { message: BLOCKED_MESSAGE, code: 'carpoolboard_blocked', details: null, hint: null };
}

function blockedResult() {
  return { data: null, error: blockedError(), status: 0, count: null };
}

// A chainable stand-in for a query builder or RPC call: every method
// returns the same object, and awaiting it gives an error result.
function blockedQuery() {
  const query = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve, reject) => Promise.resolve(blockedResult()).then(resolve, reject);
        }
        return () => query;
      },
    }
  );
  return query;
}

export function createBlockedSupabase(reason) {
  const authResult = () => Promise.resolve({ data: { session: null, user: null }, error: blockedError() });
  return {
    isBlocked: true,
    blockedReason: reason || 'blocked',
    from: () => blockedQuery(),
    rpc: () => blockedQuery(),
    functions: { invoke: () => Promise.resolve({ data: null, error: blockedError() }) },
    storage: {
      from: () => ({
        getPublicUrl: () => ({ data: { publicUrl: null } }),
        upload: () => Promise.resolve({ data: null, error: blockedError() }),
      }),
    },
    auth: {
      onAuthStateChange(callback) {
        setTimeout(() => callback('INITIAL_SESSION', null), 0);
        return { data: { subscription: { unsubscribe() {} } } };
      },
      getSession: authResult,
      setSession: authResult,
      signUp: authResult,
      verifyOtp: authResult,
      resend: authResult,
      resetPasswordForEmail: authResult,
      updateUser: authResult,
      signOut: () => Promise.resolve({ error: null }),
      startAutoRefresh() {},
      stopAutoRefresh() {},
    },
  };
}
