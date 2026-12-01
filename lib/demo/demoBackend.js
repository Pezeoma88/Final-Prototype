import { DEMO_AUTO_REPLIES, DEMO_VISITOR_ID, createDemoSeed } from './demoData';

// In-memory backend for CarpoolBoard's showcase mode (Prototype 12).
//
// It stands in for the Supabase database the real app uses, with the same
// table and column names, and the same rules the real server enforces
// (supabase/auth-2-lockdown.sql policies; the submit_my_*, accept_my_* and
// messaging functions), including their user-facing messages. That keeps
// the screens' behaviour identical without changing them.
//
// It lives only in this app's memory on this device. Nothing is saved or
// sent anywhere: every "Try the demo" starts again from demoData.js, and
// separate visitors (devices, browser tabs) never see each other's changes.

const RIDE_GONE = 'This ride is no longer available. It may have been cancelled.';
const REVIEW_RIDE_GONE = 'This ride is no longer available, so it can’t be reviewed. It may have been cancelled.';
const ALREADY_REVIEWED = 'You’ve already reviewed this ride. Reviews are final and can’t be changed.';
const MESSAGING_UNAVAILABLE = 'Messaging isn’t available for this ride.';
const AUTO_REPLY_DELAY_MS = 2500;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

// Columns the app may read from each relation (profiles never exposes email,
// as in production). Unlisted columns are refused like a column grant would.
const READABLE_COLUMNS = {
  profiles: ['id', 'username', 'name', 'role', 'bio', 'vehicle_make_model', 'avatar_path'],
  rides: ['id', 'driver_id', 'destination', 'departure_at', 'seat_count', 'created_at', 'pickup_lat', 'pickup_lng', 'pickup_label', 'destination_lat', 'destination_lng', 'destination_label'],
  ride_requests: ['id', 'ride_id', 'rider_id', 'reason', 'status', 'created_at'],
  driver_reviews: ['id', 'ride_id', 'driver_id', 'rider_id', 'rating', 'comment', 'ride_destination', 'ride_departure_at', 'created_at'],
  driver_rating_summary: ['driver_id', 'review_count', 'average_rating'],
  ride_messages: ['id', 'conversation_id', 'sender_id', 'client_message_id', 'body', 'created_at'],
};

const RIDE_WRITABLE = ['driver_id', 'destination', 'departure_at', 'seat_count', 'pickup_lat', 'pickup_lng', 'pickup_label', 'destination_lat', 'destination_lng', 'destination_label'];
const PROFILE_UPDATABLE = ['name', 'bio', 'vehicle_make_model', 'avatar_path'];

export class DemoError extends Error {
  constructor(message, { code = 'P0001', status = 400 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const rule = (message) => new DemoError(message, { code: 'P0001', status: 400 });

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

export function createDemoBackend({ now = () => Date.now(), schedule = setTimeout, cancel = clearTimeout } = {}) {
  let db = null;
  let uid = null;
  let counter = 0;
  let timers = [];

  function newId() {
    counter += 1;
    const tail = (Date.now().toString(16) + counter.toString(16).padStart(6, '0')).slice(-12).padStart(12, '0');
    return `00000000-0000-4000-9000-${tail}`;
  }
  const nowIso = () => new Date(now()).toISOString();

  function reset() {
    timers.forEach((t) => cancel(t));
    timers = [];
    db = createDemoSeed(now());
  }
  reset();

  // --- helpers -----------------------------------------------------------

  const requireUser = () => {
    if (!uid) throw new DemoError('Please sign in again.', { code: '42501', status: 401 });
    return uid;
  };
  const rideById = (rideId) => db.rides.find((r) => r.id === rideId) || null;
  const acceptedCount = (rideId) =>
    db.ride_requests.filter((q) => q.ride_id === rideId && q.status === 'accepted').length;

  function ratingSummary() {
    const byDriver = new Map();
    for (const review of db.driver_reviews) {
      const entry = byDriver.get(review.driver_id) || { driver_id: review.driver_id, total: 0, review_count: 0 };
      entry.total += review.rating;
      entry.review_count += 1;
      byDriver.set(review.driver_id, entry);
    }
    return [...byDriver.values()].map((e) => ({
      driver_id: e.driver_id,
      review_count: e.review_count,
      average_rating: Math.round((e.total / e.review_count) * 100) / 100,
    }));
  }

  function rowsFor(table) {
    switch (table) {
      case 'profiles':
      case 'rides':
      case 'ride_requests':
      case 'driver_reviews':
        return db[table];
      case 'driver_rating_summary':
        return ratingSummary();
      case 'ride_messages': {
        // Like RLS: only messages in the caller's own conversations.
        const mine = new Set(
          db.ride_conversations.filter((c) => c.driver_id === uid || c.rider_id === uid).map((c) => c.id)
        );
        return db.ride_messages.filter((m) => mine.has(m.conversation_id));
      }
      default:
        throw new DemoError(`Could not find the table 'public.${table}'`, { code: 'PGRST205', status: 404 });
    }
  }

  function matches(row, filter) {
    if (filter.or) return filter.or.some((f) => matches(row, f));
    const value = row[filter.column];
    switch (filter.op) {
      case 'eq':
        return String(value) === String(filter.value);
      case 'in':
        return filter.value.map(String).includes(String(value));
      case 'gte':
        return value != null && value >= filter.value;
      default:
        throw new DemoError(`Unsupported filter ${filter.op}`, { code: 'PGRST100', status: 400 });
    }
  }

  function project(table, rows, columns) {
    const allowed = READABLE_COLUMNS[table];
    const wanted = !columns || columns === '*' ? allowed : columns.split(',').map((c) => c.trim()).filter(Boolean);
    for (const column of wanted) {
      if (!allowed.includes(column)) {
        throw new DemoError(`permission denied for column ${column}`, { code: '42501', status: 403 });
      }
    }
    return rows.map((row) => Object.fromEntries(wanted.map((c) => [c, row[c] === undefined ? null : row[c]])));
  }

  function sortRows(rows, orders) {
    const sorted = rows.slice();
    sorted.sort((a, b) => {
      for (const { column, ascending } of orders) {
        if (a[column] === b[column]) continue;
        if (a[column] == null) return 1;
        if (b[column] == null) return -1;
        const cmp = a[column] < b[column] ? -1 : 1;
        return ascending ? cmp : -cmp;
      }
      return 0;
    });
    return sorted;
  }

  // --- writes (mirroring the RLS policies and triggers) --------------------

  function checkFutureDeparture(value) {
    const ms = new Date(value).getTime();
    if (!Number.isFinite(ms) || ms <= now()) {
      throw rule('That departure time has already passed. Please pick a time in the future.');
    }
  }

  function insertRows(table, values) {
    const me = requireUser();
    if (table !== 'rides') {
      throw new DemoError(`permission denied for table ${table}`, { code: '42501', status: 403 });
    }
    const list = Array.isArray(values) ? values : [values];
    const created = list.map((input) => {
      const row = {};
      for (const key of Object.keys(input)) {
        if (!RIDE_WRITABLE.includes(key)) {
          throw new DemoError(`permission denied for column ${key}`, { code: '42501', status: 403 });
        }
        row[key] = input[key];
      }
      if (row.driver_id !== me) {
        throw new DemoError('new row violates row-level security policy for table "rides"', { code: '42501', status: 403 });
      }
      if (!row.destination || !Number.isInteger(row.seat_count) || row.seat_count < 1) {
        throw new DemoError('new row violates check constraint', { code: '23514', status: 400 });
      }
      checkFutureDeparture(row.departure_at);
      return {
        pickup_lat: null, pickup_lng: null, pickup_label: null,
        destination_lat: null, destination_lng: null, destination_label: null,
        ...row,
        id: newId(),
        created_at: nowIso(),
      };
    });
    db.rides.push(...created);
    return created;
  }

  function updateRows(table, values, filters) {
    const me = requireUser();
    const targets = rowsFor(table).filter((row) => filters.every((f) => matches(row, f)));
    const changed = [];
    if (table === 'rides') {
      for (const key of Object.keys(values)) {
        if (!RIDE_WRITABLE.includes(key) || key === 'driver_id') {
          throw new DemoError(`permission denied for column ${key}`, { code: '42501', status: 403 });
        }
      }
      for (const ride of targets) {
        if (ride.driver_id !== me) continue; // "drivers edit own rides"
        if ('departure_at' in values) checkFutureDeparture(values.departure_at);
        if ('seat_count' in values && (!Number.isInteger(values.seat_count) || values.seat_count < 1)) {
          throw new DemoError('new row violates check constraint', { code: '23514', status: 400 });
        }
        Object.assign(ride, values);
        changed.push(ride);
      }
    } else if (table === 'ride_requests') {
      const keys = Object.keys(values);
      if (keys.length !== 1 || keys[0] !== 'status') {
        throw new DemoError('permission denied for table ride_requests', { code: '42501', status: 403 });
      }
      const next = values.status;
      for (const request of targets) {
        const ride = rideById(request.ride_id);
        const riderCancels =
          request.rider_id === me && ['pending', 'accepted'].includes(request.status) && next === 'cancelled';
        const driverDenies = ride && ride.driver_id === me && request.status === 'pending' && next === 'denied';
        if (!riderCancels && !driverDenies) continue; // outside both policies: silently skipped
        request.status = next;
        changed.push(request);
      }
    } else if (table === 'profiles') {
      for (const key of Object.keys(values)) {
        if (!PROFILE_UPDATABLE.includes(key)) {
          throw new DemoError(`permission denied for column ${key}`, { code: '42501', status: 403 });
        }
      }
      for (const profile of targets) {
        if (profile.id !== me) continue; // "users update own profile"
        const avatar = 'avatar_path' in values ? values.avatar_path : profile.avatar_path;
        if (avatar != null && !String(avatar).startsWith(`${me}/`)) {
          throw new DemoError('new row violates row-level security policy for table "profiles"', { code: '42501', status: 403 });
        }
        Object.assign(profile, values);
        changed.push(profile);
      }
    } else {
      throw new DemoError(`permission denied for table ${table}`, { code: '42501', status: 403 });
    }
    return changed;
  }

  function deleteRows(table, filters) {
    const me = requireUser();
    if (table !== 'rides') {
      throw new DemoError(`permission denied for table ${table}`, { code: '42501', status: 403 });
    }
    const removed = db.rides.filter((ride) => ride.driver_id === me && filters.every((f) => matches(ride, f)));
    const ids = new Set(removed.map((r) => r.id));
    db.rides = db.rides.filter((r) => !ids.has(r.id));
    // ON DELETE CASCADE for requests; conversations keep their history.
    db.ride_requests = db.ride_requests.filter((q) => !ids.has(q.ride_id));
    db.ride_conversations.forEach((c) => {
      if (ids.has(c.ride_id)) {
        c.ride_id = null;
        c.request_id = null;
      }
    });
    return removed;
  }

  // --- the query entry point used by demoSupabase.js ------------------------

  function runQuery(q) {
    if (!uid) {
      throw new DemoError(`permission denied for table ${q.table}`, { code: '42501', status: 401 });
    }
    let rows;
    let status = 200;
    if (q.action === 'select') {
      rows = rowsFor(q.table).filter((row) => q.filters.every((f) => matches(row, f)));
    } else if (q.action === 'insert') {
      rows = insertRows(q.table, q.values);
      status = 201;
    } else if (q.action === 'update') {
      rows = updateRows(q.table, q.values, q.filters);
    } else if (q.action === 'delete') {
      rows = deleteRows(q.table, q.filters);
    } else {
      throw new DemoError(`Unsupported action ${q.action}`, { code: 'PGRST100', status: 400 });
    }
    const count = rows.length;
    if (q.action !== 'select' && !q.returning) {
      return { data: null, count: q.count ? count : null, status: q.action === 'insert' ? 201 : 204 };
    }
    rows = sortRows(rows, q.orders);
    if (Number.isInteger(q.limit)) rows = rows.slice(0, q.limit);
    const columns = q.action === 'select' ? q.columns : q.returningColumns;
    const data = q.head ? null : project(q.table, rows, columns);
    return { data: clone(data), count: q.count ? count : null, status };
  }

  // --- messaging ------------------------------------------------------------

  function conversationState(conversation) {
    const ride = conversation.ride_id ? rideById(conversation.ride_id) : null;
    if (!ride) return 'ride_cancelled';
    const request = db.ride_requests.find((q) => q.id === conversation.request_id);
    if (!request || request.status !== 'accepted') return 'seat_cancelled';
    const departure = new Date(ride.departure_at).getTime();
    if (!Number.isFinite(departure) || now() >= departure + TWO_HOURS_MS) return 'completed';
    return 'open';
  }

  function conversationRow(conversation) {
    const ride = conversation.ride_id ? rideById(conversation.ride_id) : null;
    const state = conversationState(conversation);
    return {
      conversation_id: conversation.id,
      ride_id: conversation.ride_id,
      driver_id: conversation.driver_id,
      rider_id: conversation.rider_id,
      my_role: conversation.driver_id === uid ? 'driver' : 'rider',
      ride_destination: ride ? ride.destination : conversation.ride_destination,
      ride_departure_at: ride ? ride.departure_at : conversation.ride_departure_at,
      state,
      can_send: state === 'open',
      created_at: conversation.created_at,
      last_message_at: conversation.last_message_at,
    };
  }

  const myConversations = () =>
    db.ride_conversations
      .filter((c) => c.driver_id === uid || c.rider_id === uid)
      .sort((a, b) => ((b.last_message_at || b.created_at) > (a.last_message_at || a.created_at) ? 1 : -1));

  function previewRow(conversation) {
    const last = db.ride_messages
      .filter((m) => m.conversation_id === conversation.id)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    return {
      ...conversationRow(conversation),
      last_message_id: last ? last.id : null,
      last_message_sender_id: last ? last.sender_id : null,
      last_message_preview: last ? last.body.slice(0, 200) : null,
      last_message_created_at: last ? last.created_at : null,
    };
  }

  function scheduleAutoReply(conversation) {
    const replierId = conversation.driver_id === uid ? conversation.rider_id : conversation.driver_id;
    const sessionUid = uid;
    const timer = schedule(() => {
      timers = timers.filter((t) => t !== timer);
      if (uid !== sessionUid || !db.ride_conversations.includes(conversation)) return;
      if (conversationState(conversation) !== 'open') return;
      const count = db.ride_messages.filter((m) => m.conversation_id === conversation.id).length;
      const message = {
        id: newId(),
        conversation_id: conversation.id,
        sender_id: replierId,
        client_message_id: newId(),
        body: DEMO_AUTO_REPLIES[count % DEMO_AUTO_REPLIES.length],
        created_at: nowIso(),
      };
      db.ride_messages.push(message);
      conversation.last_message_at = message.created_at;
    }, AUTO_REPLY_DELAY_MS);
    timers.push(timer);
  }

  // --- database functions (RPC) --------------------------------------------

  const rpcs = {
    is_username_available({ p_username } = {}) {
      const name = String(p_username || '').trim().toLowerCase();
      return /^[a-z0-9_]{3,20}$/.test(name) && !db.profiles.some((p) => p.username === name);
    },

    submit_my_ride_request({ p_ride_id, p_reason } = {}) {
      const me = requireUser();
      if (!p_ride_id) throw rule('A ride is required to send a request.');
      const reason = p_reason == null ? null : String(p_reason).trim() || null;
      if (reason && Array.from(reason).length > 140) {
        throw rule('Your message to the driver can be at most 140 characters.');
      }
      const ride = rideById(p_ride_id);
      if (!ride) throw rule(RIDE_GONE);
      if (ride.driver_id === me) throw rule('You can’t request a seat on your own ride.');
      const existing = db.ride_requests.find((q) => q.ride_id === ride.id && q.rider_id === me);
      if (existing) return clone(existing);
      if (new Date(ride.departure_at).getTime() <= now()) {
        throw rule('This ride has already departed, so it is no longer accepting requests.');
      }
      if (acceptedCount(ride.id) >= ride.seat_count) {
        throw rule('This ride is full, so it is not accepting requests.');
      }
      const row = { id: newId(), ride_id: ride.id, rider_id: me, reason, status: 'pending', created_at: nowIso() };
      db.ride_requests.push(row);
      return clone(row);
    },

    accept_my_ride_request({ p_request_id } = {}) {
      const me = requireUser();
      const request = db.ride_requests.find((q) => q.id === p_request_id);
      if (!request) throw rule('This request no longer exists. Pull down to refresh.');
      const ride = rideById(request.ride_id);
      if (!ride || ride.driver_id !== me) throw rule('Only this ride’s driver can accept its requests.');
      if (new Date(ride.departure_at).getTime() <= now()) {
        throw rule('This ride has already departed, so its requests can no longer be accepted.');
      }
      if (request.status !== 'pending') throw rule('This request is no longer pending. Pull down to refresh.');
      if (acceptedCount(ride.id) >= ride.seat_count) throw rule('This ride is full, so no more requests can be accepted.');
      request.status = 'accepted';
      // Like the real function: the rider's other pending requests are withdrawn.
      db.ride_requests.forEach((q) => {
        if (q.rider_id === request.rider_id && q.status === 'pending' && q.id !== request.id) {
          q.status = 'cancelled';
        }
      });
      return null;
    },

    submit_my_driver_review({ p_ride_id, p_rating, p_comment } = {}) {
      const me = requireUser();
      if (!p_ride_id) throw rule('A ride is required to leave a review.');
      if (!Number.isInteger(p_rating) || p_rating < 1 || p_rating > 5) {
        throw rule('Please choose a rating from 1 to 5 stars.');
      }
      const comment = p_comment == null ? null : String(p_comment).trim() || null;
      if (comment && Array.from(comment).length > 300) throw rule('Your review can be at most 300 characters.');
      const ride = rideById(p_ride_id);
      if (!ride) throw rule(REVIEW_RIDE_GONE);
      const existing = db.driver_reviews.find((r) => r.ride_id === ride.id && r.rider_id === me);
      if (existing) {
        if (existing.rating === p_rating && existing.comment === comment) return clone(existing);
        throw rule(ALREADY_REVIEWED);
      }
      if (ride.driver_id === me) throw rule('You can’t review your own ride.');
      const request = db.ride_requests.find((q) => q.ride_id === ride.id && q.rider_id === me);
      if (!request || request.status !== 'accepted') {
        throw rule('Only riders with a confirmed seat on this ride can review it.');
      }
      if (request.created_at > ride.departure_at) {
        throw rule('This seat was requested after the ride’s departure time, so the ride can’t be reviewed.');
      }
      if (now() < new Date(ride.departure_at).getTime()) {
        throw rule('You can review this ride once its scheduled departure time arrives.');
      }
      const review = {
        id: newId(),
        ride_id: ride.id,
        driver_id: ride.driver_id,
        rider_id: me,
        rating: p_rating,
        comment,
        ride_destination: ride.destination,
        ride_departure_at: ride.departure_at,
        created_at: nowIso(),
      };
      db.driver_reviews.push(review);
      return clone(review);
    },

    open_my_ride_conversation({ p_ride_id, p_rider_id = null } = {}) {
      const me = requireUser();
      const ride = rideById(p_ride_id);
      if (!ride) throw rule(MESSAGING_UNAVAILABLE);
      let riderId;
      if (ride.driver_id === me) {
        if (!p_rider_id || p_rider_id === me) throw rule(MESSAGING_UNAVAILABLE);
        riderId = p_rider_id;
      } else {
        if (p_rider_id && p_rider_id !== me) throw rule(MESSAGING_UNAVAILABLE);
        riderId = me;
      }
      let conversation = db.ride_conversations.find((c) => c.ride_id === ride.id && c.rider_id === riderId);
      if (!conversation) {
        const request = db.ride_requests.find((q) => q.ride_id === ride.id && q.rider_id === riderId);
        if (!request || request.status !== 'accepted') throw rule(MESSAGING_UNAVAILABLE);
        conversation = {
          id: newId(),
          ride_id: ride.id,
          request_id: request.id,
          driver_id: ride.driver_id,
          rider_id: riderId,
          ride_destination: ride.destination,
          ride_departure_at: ride.departure_at,
          created_at: nowIso(),
          last_message_at: null,
        };
        if (conversationState(conversation) !== 'open') throw rule(MESSAGING_UNAVAILABLE);
        db.ride_conversations.push(conversation);
      }
      return [conversationRow(conversation)];
    },

    list_my_ride_conversations({ p_conversation_id = null } = {}) {
      requireUser();
      return myConversations()
        .filter((c) => !p_conversation_id || c.id === p_conversation_id)
        .map(conversationRow);
    },

    list_my_ride_conversation_previews() {
      requireUser();
      return myConversations().map(previewRow);
    },

    send_my_ride_message({ p_conversation_id, p_client_message_id, p_body } = {}) {
      const me = requireUser();
      const conversation = myConversations().find((c) => c.id === p_conversation_id);
      if (!conversation) throw rule(MESSAGING_UNAVAILABLE);
      const repeat = db.ride_messages.find(
        (m) => m.conversation_id === conversation.id && m.sender_id === me && m.client_message_id === p_client_message_id
      );
      if (repeat) return [clone(repeat)];
      const state = conversationState(conversation);
      if (state === 'ride_cancelled') throw rule('This ride was cancelled, so the chat is read-only.');
      if (state === 'seat_cancelled') throw rule('This seat was cancelled, so the chat is read-only.');
      if (state !== 'open') throw rule('This ride has ended, so the chat is read-only.');
      const body = String(p_body || '').trim();
      const length = Array.from(body).length;
      if (length < 1 || length > 1000) throw rule('Messages must be 1 to 1,000 characters.');
      const message = {
        id: newId(),
        conversation_id: conversation.id,
        sender_id: me,
        client_message_id: p_client_message_id,
        body,
        created_at: nowIso(),
      };
      db.ride_messages.push(message);
      conversation.last_message_at = message.created_at;
      scheduleAutoReply(conversation);
      return [clone(message)];
    },
  };

  function runRpc(name, args) {
    const fn = rpcs[name];
    if (!fn) {
      throw new DemoError(`Could not find the function public.${name}`, { code: 'PGRST202', status: 404 });
    }
    if (name !== 'is_username_available' && !uid) {
      throw new DemoError('permission denied for function', { code: '42501', status: 401 });
    }
    return { data: fn(args || {}), status: 200 };
  }

  return {
    reset,
    runQuery,
    runRpc,
    signIn(userId = DEMO_VISITOR_ID) {
      reset();
      uid = userId;
    },
    signOut() {
      uid = null;
      reset();
    },
    currentUserId: () => uid,
    // For tests only: act as another sample person without resetting data.
    _actAs(userId) {
      uid = userId;
    },
    _snapshot: () => clone(db),
  };
}
