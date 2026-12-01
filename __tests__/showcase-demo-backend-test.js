// Prototype 12 — showcase mode: the in-memory demo backend.
//
// The app's real data helpers (lib/rideRequests, lib/reviews,
// lib/messaging, lib/board) run against the demo client, exactly as the
// screens use them, so these tests exercise the same code paths.
//
//   DB-1  signed-out access is refused
//   DB-2  fictional sample data only; private columns stay private
//   DB-3  posting rides (and the future-departure rule)
//   DB-4  requesting seats (server rules and messages)
//   DB-5  accept / deny and seat availability
//   DB-6  riders cancel seats and withdraw requests
//   DB-7  row rules: nobody changes someone else's rows
//   DB-8  cancelling a ride
//   DB-9  reviews
//   DB-10 simulated messaging with an automatic reply
//   DB-11 visitors are independent; each demo starts fresh
//   DB-12 nothing touches the network
import { createDemoSupabase, parseOrFilter } from '../lib/demo/demoSupabase';
import { createDemoBackend } from '../lib/demo/demoBackend';
import { DEMO_PEOPLE, DEMO_VISITOR_EMAIL, DEMO_VISITOR_ID, createDemoSeed } from '../lib/demo/demoData';

const mockDemo = { client: null };
jest.mock('../lib/supabase', () => ({
  get supabase() {
    return mockDemo.client;
  },
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => `cmid-${Math.random()}`) }), { virtual: true });

const { buildDriversFromRows } = require('../lib/board');
const { submitRideRequest, lookupRideRequest, withdrawRideRequest } = require('../lib/rideRequests');
const { loadReviewData, submitDriverReview } = require('../lib/reviews');
const messaging = require('../lib/messaging');

const P = DEMO_PEOPLE;
const RIDE = {
  visitorOwn: '00000000-0000-4000-8000-000000000201',
  jordanOpen: '00000000-0000-4000-8000-000000000202',
  marcusOpen: '00000000-0000-4000-8000-000000000203',
  sofiaFull: '00000000-0000-4000-8000-000000000204',
  niaConfirmed: '00000000-0000-4000-8000-000000000205',
  jordanPast: '00000000-0000-4000-8000-000000000206',
};
const REQ = {
  priyaOnOwn: '00000000-0000-4000-8000-000000000301',
  theoOnOwn: '00000000-0000-4000-8000-000000000302',
  niaOnOwn: '00000000-0000-4000-8000-000000000303',
  visitorOnNia: '00000000-0000-4000-8000-000000000307',
};
const HOUR = 60 * 60 * 1000;

let scheduled;
function makeClient() {
  scheduled = [];
  const backend = createDemoBackend({
    schedule: (fn, ms) => {
      const handle = { fn, ms };
      scheduled.push(handle);
      return handle;
    },
    cancel: (handle) => {
      scheduled = scheduled.filter((h) => h !== handle);
    },
  });
  return createDemoSupabase({ latencyMs: 0, backend });
}

async function signedInClient() {
  const client = makeClient();
  await client.auth.signInDemoVisitor();
  mockDemo.client = client;
  return client;
}

// Loads the board the way App.js loadBoard does and builds the UI shape.
async function loadBoard(client) {
  const rides = await client
    .from('rides')
    .select('id, driver_id, destination, departure_at, seat_count, created_at, pickup_lat, pickup_lng, pickup_label, destination_lat, destination_lng, destination_label')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  const requests = await client
    .from('ride_requests')
    .select('id, ride_id, rider_id, reason, status, created_at')
    .in('status', ['pending', 'accepted'])
    .order('created_at', { ascending: true });
  const ids = [...new Set([...rides.data.map((r) => r.driver_id), ...requests.data.map((r) => r.rider_id)])];
  const profiles = await client.from('profiles').select('id, name, avatar_path').in('id', ids);
  expect(rides.error).toBeNull();
  expect(requests.error).toBeNull();
  expect(profiles.error).toBeNull();
  const byId = Object.fromEntries(profiles.data.map((row) => [row.id, row]));
  const drivers = buildDriversFromRows(rides.data, requests.data, byId, null);
  return Object.fromEntries(drivers.map((d) => [d.id, d]));
}

let fetchSpy;
let xhrOpenSpy;
const savedFetch = global.fetch;
const savedXhr = global.XMLHttpRequest;
beforeEach(() => {
  fetchSpy = jest.fn(() => Promise.reject(new Error('network used')));
  global.fetch = fetchSpy;
  xhrOpenSpy = jest.fn();
  global.XMLHttpRequest = function FakeXhr() {};
  global.XMLHttpRequest.prototype.open = xhrOpenSpy;
});
afterEach(() => {
  // DB-12, for every test: the demo never reached the network.
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrOpenSpy).not.toHaveBeenCalled();
  global.fetch = savedFetch;
  global.XMLHttpRequest = savedXhr;
});

describe('DB-1: signed-out access is refused', () => {
  test('tables and RPCs need the demo session', async () => {
    const client = makeClient();
    const rides = await client.from('rides').select('id');
    expect(rides.data).toBeNull();
    expect(rides.status).toBe(401);
    const rpc = await client.rpc('submit_my_ride_request', { p_ride_id: RIDE.marcusOpen });
    expect(rpc.status).toBe(401);
  });

  test('real-account flows are refused with a demo message, never sent anywhere', async () => {
    const client = makeClient();
    for (const call of [
      () => client.auth.signUp({ email: 'someone@example.com', password: 'Password1' }),
      () => client.auth.verifyOtp({ email: 'someone@example.com', token: '123456', type: 'signup' }),
      () => client.auth.resetPasswordForEmail('someone@example.com'),
      () => client.auth.setSession({ access_token: 'a', refresh_token: 'b' }),
      () => client.functions.invoke('username-sign-in', { body: { username: 'x', password: 'y' } }),
    ]) {
      const { error } = await call();
      expect(error.message).toMatch(/Try the demo/);
    }
  });
});

describe('DB-2: fictional sample data only', () => {
  test('the seed has no photos, no real email domains, and fictional usernames', () => {
    const seed = createDemoSeed(Date.now());
    expect(seed.profiles).toHaveLength(7);
    for (const profile of seed.profiles) {
      expect(profile.avatar_path).toBeNull();
      expect(profile).not.toHaveProperty('email');
    }
    expect(DEMO_VISITOR_EMAIL).toMatch(/@demo\.example$/);
    const text = JSON.stringify(seed);
    expect(text).not.toMatch(/@(smu\.edu|gmail\.com|yahoo\.com|outlook\.com|icloud\.com)/i);
    expect(text).not.toMatch(/https?:\/\//);
    // Bios, reasons, reviews and messages say they are samples.
    for (const profile of seed.profiles) expect(profile.bio).toMatch(/[Ss]ample|showcase/);
  });

  test('board reads work and private columns stay private', async () => {
    const client = await signedInClient();
    const board = await loadBoard(client);
    expect(Object.keys(board)).toHaveLength(6);
    expect(board[RIDE.jordanOpen].name).toBe('Jordan Rivera');
    const email = await client.from('profiles').select('id, email');
    expect(email.error.code).toBe('42501');
  });

  test('the visitor profile loads like a real account', async () => {
    const client = await signedInClient();
    const { data } = await client
      .from('profiles')
      .select('id, username, name, role, bio, vehicle_make_model, avatar_path')
      .eq('id', DEMO_VISITOR_ID)
      .maybeSingle();
    expect(data.username).toBe('demo_visitor');
    expect((await client.auth.getSession()).data.session.user.email).toBe(DEMO_VISITOR_EMAIL);
  });
});

describe('DB-3: posting rides', () => {
  const ride = (overrides = {}) => ({
    driver_id: DEMO_VISITOR_ID,
    destination: 'Downtown Dallas',
    departure_at: new Date(Date.now() + 4 * HOUR).toISOString(),
    seat_count: 2,
    pickup_lat: 32.84354,
    pickup_lng: -96.7833,
    pickup_label: 'Hughes-Trigg Student Center',
    ...overrides,
  });

  test('a new ride appears on the board with all seats open', async () => {
    const client = await signedInClient();
    const { data, error, status } = await client.from('rides').insert(ride()).select('id');
    expect(error).toBeNull();
    expect(status).toBe(201);
    const board = await loadBoard(client);
    expect(board[data[0].id]).toMatchObject({ destination: 'Downtown Dallas', totalSeats: 2, seats: 2 });
  });

  test('a past departure is refused with the server’s message', async () => {
    const client = await signedInClient();
    const { error } = await client.from('rides').insert(ride({ departure_at: new Date(Date.now() - HOUR).toISOString() })).select('id');
    expect(error).toMatchObject({ code: 'P0001', message: 'That departure time has already passed. Please pick a time in the future.' });
  });

  test('posting as someone else is refused', async () => {
    const client = await signedInClient();
    const { error, status } = await client.from('rides').insert(ride({ driver_id: P.jordan })).select('id');
    expect(status).toBe(403);
    expect(error.code).toBe('42501');
  });

  test('editing own ride works; seat count can be checked first', async () => {
    const client = await signedInClient();
    const { count } = await client
      .from('ride_requests')
      .select('id', { count: 'exact', head: true })
      .eq('ride_id', RIDE.visitorOwn)
      .eq('status', 'accepted');
    expect(count).toBe(1);
    const { data } = await client.from('rides').update({ seat_count: 4 }).eq('id', RIDE.visitorOwn).eq('driver_id', DEMO_VISITOR_ID).select('id');
    expect(data).toHaveLength(1);
    expect((await loadBoard(client))[RIDE.visitorOwn]).toMatchObject({ totalSeats: 4, seats: 3 });
  });
});

describe('DB-4: requesting seats through lib/rideRequests', () => {
  test('a request is created as pending, and repeating it returns the same row', async () => {
    await signedInClient();
    const first = await submitRideRequest({ rideId: RIDE.marcusOpen, reason: '  Sample: one backpack ' });
    expect(first.kind).toBe('row');
    expect(first.row).toMatchObject({ status: 'pending', rider_id: DEMO_VISITOR_ID, reason: 'Sample: one backpack' });
    const again = await submitRideRequest({ rideId: RIDE.marcusOpen, reason: 'different' });
    expect(again.row.id).toBe(first.row.id);
    const looked = await lookupRideRequest({ rideId: RIDE.marcusOpen, riderId: DEMO_VISITOR_ID });
    expect(looked).toMatchObject({ ok: true, row: { id: first.row.id } });
  });

  test.each([
    [RIDE.visitorOwn, 'You can’t request a seat on your own ride.'],
    [RIDE.sofiaFull, 'This ride is full, so it is not accepting requests.'],
    ['00000000-0000-4000-8000-00000000ffff', 'This ride is no longer available. It may have been cancelled.'],
  ])('ride %s is refused with the server’s message', async (rideId, message) => {
    await signedInClient();
    expect(await submitRideRequest({ rideId })).toEqual({ kind: 'refused', message, retryable: false });
  });

  test('a departed ride is refused', async () => {
    const client = await signedInClient();
    client.backend.signIn(P.priya); // test-only: act as another sample person
    expect(await submitRideRequest({ rideId: RIDE.jordanPast })).toMatchObject({
      kind: 'refused',
      message: 'This ride has already departed, so it is no longer accepting requests.',
    });
  });

  test('a message over 140 characters is refused', async () => {
    await signedInClient();
    expect((await submitRideRequest({ rideId: RIDE.marcusOpen, reason: 'x'.repeat(141) })).message).toMatch(/140 characters/);
  });

  test('an abandoned request reports "uncertain", like a lost network answer', async () => {
    mockDemo.client = makeClient();
    await mockDemo.client.auth.signInDemoVisitor();
    mockDemo.client.latencyMs = 50;
    const controller = new AbortController();
    const pending = submitRideRequest({ rideId: RIDE.marcusOpen, signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ kind: 'uncertain', cause: 'abandoned' });
  });
});

describe('DB-5: accept / deny and seat availability', () => {
  test('accepting takes a seat; denying leaves seats unchanged', async () => {
    const client = await signedInClient();
    expect((await loadBoard(client))[RIDE.visitorOwn]).toMatchObject({ totalSeats: 3, seats: 2 });
    expect((await loadBoard(client))[RIDE.visitorOwn].pendingRequests).toHaveLength(2);

    const accept = await client.rpc('accept_my_ride_request', { p_request_id: REQ.theoOnOwn });
    expect(accept.error).toBeNull();
    let own = (await loadBoard(client))[RIDE.visitorOwn];
    expect(own.seats).toBe(1);
    expect(own.matchedRiders.map((r) => r.name)).toEqual(['Priya Natarajan', 'Theo Park']);

    const deny = await client.from('ride_requests').update({ status: 'denied' }).eq('id', REQ.niaOnOwn).eq('status', 'pending').select('id');
    expect(deny.data).toHaveLength(1);
    own = (await loadBoard(client))[RIDE.visitorOwn];
    expect(own.seats).toBe(1);
    expect(own.pendingRequests).toHaveLength(0);

    const late = await client.rpc('accept_my_ride_request', { p_request_id: REQ.niaOnOwn });
    expect(late.error.message).toMatch(/no longer pending/);
  });

  test('accepting a rider withdraws their other pending requests', async () => {
    const client = await signedInClient();
    // Theo (pending on the visitor's ride in the sample data) also asks Marcus.
    client.backend._actAs(P.theo);
    const theoOnMarcus = await submitRideRequest({ rideId: RIDE.marcusOpen });
    expect(theoOnMarcus.row.status).toBe('pending');
    client.backend._actAs(DEMO_VISITOR_ID);
    await client.rpc('accept_my_ride_request', { p_request_id: REQ.theoOnOwn });
    const rows = client.backend._snapshot().ride_requests;
    expect(rows.find((q) => q.id === REQ.theoOnOwn).status).toBe('accepted');
    expect(rows.find((q) => q.id === theoOnMarcus.row.id).status).toBe('cancelled');
  });

  test('a full ride can’t accept more riders', async () => {
    const client = await signedInClient();
    await client.from('rides').update({ seat_count: 1 }).eq('id', RIDE.visitorOwn).select('id');
    const { error } = await client.rpc('accept_my_ride_request', { p_request_id: REQ.theoOnOwn });
    expect(error.message).toMatch(/full/);
  });

  test('only the ride’s driver can accept', async () => {
    const client = await signedInClient();
    const { error } = await client.rpc('accept_my_ride_request', { p_request_id: '00000000-0000-4000-8000-000000000304' });
    expect(error.message).toBe('Only this ride’s driver can accept its requests.');
  });
});

describe('DB-6: riders cancel seats and withdraw requests', () => {
  test('cancelling a confirmed seat frees it', async () => {
    const client = await signedInClient();
    expect((await loadBoard(client))[RIDE.niaConfirmed].seats).toBe(2);
    const { data } = await client.from('ride_requests').update({ status: 'cancelled' }).eq('id', REQ.visitorOnNia).eq('status', 'accepted').select('id');
    expect(data).toHaveLength(1);
    expect((await loadBoard(client))[RIDE.niaConfirmed].seats).toBe(3);
  });

  test('withdrawing a pending request through lib/rideRequests', async () => {
    await signedInClient();
    const { row } = await submitRideRequest({ rideId: RIDE.jordanOpen });
    expect(await withdrawRideRequest(row.id)).toMatchObject({ ok: true, row: { status: 'cancelled' } });
    expect(await withdrawRideRequest(row.id)).toEqual({ ok: false });
  });
});

describe('DB-7: nobody changes someone else’s rows', () => {
  test('another driver’s ride is not updated or deleted', async () => {
    const client = await signedInClient();
    const upd = await client.from('rides').update({ seat_count: 8 }).eq('id', RIDE.jordanOpen).select('id');
    expect(upd.data).toEqual([]);
    const del = await client.from('rides').delete().eq('id', RIDE.jordanOpen).select('id');
    expect(del.data).toEqual([]);
    expect((await loadBoard(client))[RIDE.jordanOpen].totalSeats).toBe(3);
  });

  test('a request on someone else’s ride can’t be denied, and only status can change', async () => {
    const client = await signedInClient();
    const deny = await client.from('ride_requests').update({ status: 'denied' }).eq('id', '00000000-0000-4000-8000-000000000304').select('id');
    expect(deny.data).toEqual([]);
    const reason = await client.from('ride_requests').update({ reason: 'x' }).eq('id', REQ.theoOnOwn).select('id');
    expect(reason.error.code).toBe('42501');
  });

  test('profiles: own row only, allowed columns only, photo in own folder only', async () => {
    const client = await signedInClient();
    const mine = await client.from('profiles').update({ name: 'Visitor Two', bio: 'Sample' }).eq('id', DEMO_VISITOR_ID).select('id, name');
    expect(mine.data).toEqual([{ id: DEMO_VISITOR_ID, name: 'Visitor Two' }]);
    const other = await client.from('profiles').update({ name: 'Hacked' }).eq('id', P.jordan).select('id');
    expect(other.data).toEqual([]);
    expect((await client.from('profiles').update({ username: 'x' }).eq('id', DEMO_VISITOR_ID).select('id')).error.code).toBe('42501');
    expect((await client.from('profiles').update({ avatar_path: `${P.jordan}/1.jpg` }).eq('id', DEMO_VISITOR_ID).select('id')).error.code).toBe('42501');
  });

  test('demo photos stay local: upload keeps only the local URI, in the visitor’s folder', async () => {
    const client = await signedInClient();
    const path = `${DEMO_VISITOR_ID}/1700000000000.jpg`;
    expect((await client.storage.from('avatars').upload(path, null, { localUri: 'file:///photo.jpg' })).error).toBeNull();
    expect(client.storage.from('avatars').getPublicUrl(path).data.publicUrl).toBe('file:///photo.jpg');
    expect((await client.storage.from('avatars').upload(`${P.jordan}/1.jpg`, null, { localUri: 'file:///x.jpg' })).error).toBeTruthy();
  });
});

describe('DB-8: cancelling a ride', () => {
  test('removes its requests and makes its chat read-only', async () => {
    const client = await signedInClient();
    const { data } = await client.from('rides').delete().eq('id', RIDE.visitorOwn).eq('driver_id', DEMO_VISITOR_ID).select('id');
    expect(data).toHaveLength(1);
    expect((await loadBoard(client))[RIDE.visitorOwn]).toBeUndefined();
    const list = await messaging.listRideConversations();
    const archived = list.conversations.find((c) => c.riderId === P.priya);
    expect(archived).toMatchObject({ state: 'ride_cancelled', canSend: false, rideId: null });
  });
});

describe('DB-9: reviews through lib/reviews', () => {
  test('the finished ride can be reviewed once; the rating summary updates', async () => {
    await signedInClient();
    const before = await loadReviewData({ driverIds: [P.jordan], myProfileId: DEMO_VISITOR_ID });
    expect(before.ratingSummaries[P.jordan]).toEqual({ average: 4.5, count: 2 });

    const saved = await submitDriverReview({ rideId: RIDE.jordanPast, rating: 5, comment: ' Sample review ' });
    expect(saved.kind).toBe('saved');
    expect(await submitDriverReview({ rideId: RIDE.jordanPast, rating: 5, comment: 'Sample review' })).toMatchObject({ kind: 'saved' });
    expect((await submitDriverReview({ rideId: RIDE.jordanPast, rating: 3, comment: '' })).kind).toBe('already_reviewed');

    const after = await loadReviewData({ driverIds: [P.jordan], myProfileId: DEMO_VISITOR_ID });
    expect(after.ratingSummaries[P.jordan].count).toBe(3);
    expect(after.reviewRows.some((r) => r.rider_id === DEMO_VISITOR_ID)).toBe(true);
  });

  test('an upcoming ride can’t be reviewed yet', async () => {
    await signedInClient();
    expect(await submitDriverReview({ rideId: RIDE.niaConfirmed, rating: 5, comment: '' })).toEqual({
      kind: 'refused',
      message: 'You can review this ride once its scheduled departure time arrives.',
    });
  });

  test('or() filters are parsed like PostgREST', () => {
    expect(parseOrFilter('driver_id.in.(a,b),rider_id.eq.c')).toEqual([
      { column: 'driver_id', op: 'in', value: ['a', 'b'] },
      { column: 'rider_id', op: 'eq', value: 'c' },
    ]);
  });
});

describe('DB-10: simulated messaging through lib/messaging', () => {
  test('previews list the visitor’s sample chats only', async () => {
    await signedInClient();
    const result = await messaging.listRideConversationPreviews();
    expect(result.kind).toBe('ok');
    expect(result.conversations).toHaveLength(2);
    expect(result.conversations.every((c) => c.lastMessage && c.state === 'open')).toBe(true);
  });

  test('sending a message stores it once, and the other person replies automatically', async () => {
    await signedInClient();
    const { conversation } = await messaging.openRideConversation({ rideId: RIDE.niaConfirmed });
    const sent = await messaging.sendRideMessage({ conversationId: conversation.id, clientMessageId: 'c-1', body: ' Hello! ' });
    expect(sent).toMatchObject({ kind: 'ok', message: { body: 'Hello!', senderId: DEMO_VISITOR_ID } });
    const retry = await messaging.sendRideMessage({ conversationId: conversation.id, clientMessageId: 'c-1', body: 'Hello!' });
    expect(retry.message.id).toBe(sent.message.id);

    expect(scheduled.length).toBeGreaterThan(0);
    scheduled.splice(0).forEach((h) => h.fn());
    const { messages } = await messaging.loadMessages({ conversationId: conversation.id });
    const last = messages[messages.length - 1];
    expect(last.senderId).toBe(P.nia);
    expect(last.body).toMatch(/[Ss]ample reply/);
  });

  test('a driver can start a chat only with an accepted rider', async () => {
    const client = await signedInClient();
    const refused = await messaging.openRideConversation({ rideId: RIDE.visitorOwn, riderId: P.theo });
    expect(refused.kind).toBe('refused');
    await client.rpc('accept_my_ride_request', { p_request_id: REQ.theoOnOwn });
    const opened = await messaging.openRideConversation({ rideId: RIDE.visitorOwn, riderId: P.theo });
    expect(opened).toMatchObject({ kind: 'ok', conversation: { myRole: 'driver', canSend: true } });
  });

  test('messages of conversations the visitor isn’t in can’t be read', async () => {
    const client = await signedInClient();
    const { data } = await client.from('ride_messages').select('id, conversation_id, sender_id, client_message_id, body, created_at');
    const conversationIds = new Set(data.map((m) => m.conversation_id));
    expect([...conversationIds].sort()).toEqual(['00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000502']);
  });
});

describe('DB-11: visitors are independent', () => {
  test('two demo clients never share changes', async () => {
    const a = makeClient();
    const b = makeClient();
    await a.auth.signInDemoVisitor();
    await b.auth.signInDemoVisitor();
    await a.from('rides').delete().eq('id', RIDE.visitorOwn).select('id');
    expect((await b.from('rides').select('id').eq('id', RIDE.visitorOwn)).data).toHaveLength(1);
  });

  test('starting the demo again restores the original sample data', async () => {
    const client = await signedInClient();
    await client.from('rides').delete().eq('id', RIDE.visitorOwn).select('id');
    await client.auth.signOut();
    await client.auth.signInDemoVisitor();
    expect((await client.from('rides').select('id').eq('id', RIDE.visitorOwn)).data).toHaveLength(1);
  });

  test('sign-out tells listeners and pending auto-replies are cancelled', async () => {
    const client = await signedInClient();
    const events = [];
    client.auth.onAuthStateChange((event) => events.push(event));
    await messaging.sendRideMessage({ conversationId: '00000000-0000-4000-8000-000000000501', clientMessageId: 'c-2', body: 'Hi' });
    expect(scheduled).toHaveLength(1);
    await client.auth.signOut();
    expect(events).toContain('SIGNED_OUT');
    expect(scheduled).toHaveLength(0);
  });
});
