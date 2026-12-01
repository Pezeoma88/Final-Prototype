import { PICKUP_LOCATIONS } from '../pickupLocations';
import { DESTINATION_LOCATIONS } from '../destinationLocations';

// Fictional sample data for CarpoolBoard's showcase mode (Prototype 12).
//
// Everything here is made up for the demo: people, bios, cars, rides,
// requests, reviews and messages. None of it comes from the production
// database, its backups, or any real account, and there are no photos (every
// person shows initials). Pickup and destination points are the app's own
// preset public landmarks (lib/pickupLocations.js, destinationLocations.js).
//
// Times are relative to "now" so the board always has upcoming rides, one
// full ride, and one finished ride the visitor can review.

export const DEMO_VISITOR_ID = '00000000-0000-4000-8000-00000000d001';
export const DEMO_VISITOR_EMAIL = 'visitor@demo.example';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const DEMO_PEOPLE = {
  visitor: DEMO_VISITOR_ID,
  jordan: id(101),
  priya: id(102),
  marcus: id(103),
  sofia: id(104),
  theo: id(105),
  nia: id(106),
};

function place(list, key) {
  const found = list.find((item) => item.key === key);
  if (!found) {
    throw new Error(`demoData: unknown location ${key}`);
  }
  return found;
}

const pickup = (key) => {
  const p = place(PICKUP_LOCATIONS, key);
  return { pickup_lat: p.latitude, pickup_lng: p.longitude, pickup_label: p.label };
};
const destination = (key) => {
  const d = place(DESTINATION_LOCATIONS, key);
  return { destination: d.label, destination_lat: d.latitude, destination_lng: d.longitude, destination_label: d.label };
};

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

// A fresh copy of the sample data. Each "Try the demo" starts from this, so
// one visitor's changes never carry over to the next.
export function createDemoSeed(nowMs = Date.now()) {
  const at = (offsetMs) => new Date(nowMs + offsetMs).toISOString();
  const P = DEMO_PEOPLE;

  const profiles = [
    { id: P.visitor, username: 'demo_visitor', name: 'Demo Visitor', role: 'rider', bio: 'Trying out CarpoolBoard at the showcase.', vehicle_make_model: 'Demo Hatchback (sample)', avatar_path: null },
    { id: P.jordan, username: 'jordan_r', name: 'Jordan Rivera', role: 'driver', bio: 'Sample driver. Usually heading to the airport on Fridays.', vehicle_make_model: 'Blue Sedan (sample)', avatar_path: null },
    { id: P.priya, username: 'priya_n', name: 'Priya Natarajan', role: 'rider', bio: 'Sample rider. Happy to split parking.', vehicle_make_model: null, avatar_path: null },
    { id: P.marcus, username: 'marcus_b', name: 'Marcus Bell', role: 'driver', bio: 'Sample driver. Quiet rides, good playlists.', vehicle_make_model: 'Gray SUV (sample)', avatar_path: null },
    { id: P.sofia, username: 'sofia_a', name: 'Sofia Alvarez', role: 'driver', bio: 'Sample driver. Weekend shopping runs.', vehicle_make_model: 'Red Compact (sample)', avatar_path: null },
    { id: P.theo, username: 'theo_p', name: 'Theo Park', role: 'rider', bio: 'Sample rider.', vehicle_make_model: null, avatar_path: null },
    { id: P.nia, username: 'nia_o', name: 'Nia Okafor', role: 'driver', bio: 'Sample driver. Early flights are my thing.', vehicle_make_model: 'White Minivan (sample)', avatar_path: null },
  ];

  const rides = [
    // The visitor's own ride, with requests waiting for them to answer.
    { id: id(201), driver_id: P.visitor, departure_at: at(26 * HOUR), seat_count: 3, created_at: at(-5 * HOUR), ...pickup('fondren-library'), ...destination('northpark-center') },
    // Open seats the visitor can request.
    { id: id(202), driver_id: P.jordan, departure_at: at(3 * HOUR), seat_count: 3, created_at: at(-4 * HOUR), ...pickup('hughes-trigg'), ...destination('love-field') },
    { id: id(203), driver_id: P.marcus, departure_at: at(5 * HOUR + 30 * MINUTE), seat_count: 4, created_at: at(-3 * HOUR), ...pickup('dallas-hall'), ...destination('downtown-dallas') },
    // Full: every seat is taken.
    { id: id(204), driver_id: P.sofia, departure_at: at(28 * HOUR), seat_count: 2, created_at: at(-2 * HOUR), ...pickup('moody-coliseum'), ...destination('ut-dallas') },
    // The visitor already has a confirmed seat here (and a chat with Nia).
    { id: id(205), driver_id: P.nia, departure_at: at(7 * HOUR), seat_count: 3, created_at: at(-6 * HOUR), ...pickup('mockingbird-station'), ...destination('dfw-airport') },
    // Finished: the visitor rode along and can now review Jordan.
    { id: id(206), driver_id: P.jordan, departure_at: at(-3 * HOUR), seat_count: 2, created_at: at(-30 * HOUR), ...pickup('dedman-center'), ...destination('northpark-center') },
  ];

  const ride_requests = [
    { id: id(301), ride_id: id(201), rider_id: P.priya, reason: 'Sample request: I can meet at the library steps.', status: 'accepted', created_at: at(-4 * HOUR) },
    { id: id(302), ride_id: id(201), rider_id: P.theo, reason: 'Sample request: picking up a birthday gift.', status: 'pending', created_at: at(-3 * HOUR) },
    { id: id(303), ride_id: id(201), rider_id: P.nia, reason: null, status: 'pending', created_at: at(-2 * HOUR) },
    { id: id(304), ride_id: id(202), rider_id: P.priya, reason: 'Sample request: one carry-on bag.', status: 'accepted', created_at: at(-3 * HOUR) },
    { id: id(305), ride_id: id(204), rider_id: P.marcus, reason: null, status: 'accepted', created_at: at(-90 * MINUTE) },
    { id: id(306), ride_id: id(204), rider_id: P.theo, reason: null, status: 'accepted', created_at: at(-80 * MINUTE) },
    { id: id(307), ride_id: id(205), rider_id: P.visitor, reason: 'Sample request: catching an early flight.', status: 'accepted', created_at: at(-5 * HOUR) },
    { id: id(308), ride_id: id(206), rider_id: P.visitor, reason: null, status: 'accepted', created_at: at(-28 * HOUR) },
    { id: id(309), ride_id: id(206), rider_id: P.theo, reason: null, status: 'accepted', created_at: at(-27 * HOUR) },
  ];

  const driver_reviews = [
    { id: id(401), ride_id: null, driver_id: P.jordan, rider_id: P.theo, rating: 5, comment: 'Sample review: on time and friendly.', ride_destination: 'Dallas Love Field', ride_departure_at: at(-8 * 24 * HOUR), created_at: at(-8 * 24 * HOUR + 3 * HOUR) },
    { id: id(402), ride_id: null, driver_id: P.jordan, rider_id: P.sofia, rating: 4, comment: 'Sample review: smooth ride.', ride_destination: 'NorthPark Center', ride_departure_at: at(-5 * 24 * HOUR), created_at: at(-5 * 24 * HOUR + 2 * HOUR) },
    { id: id(403), ride_id: null, driver_id: P.nia, rider_id: P.priya, rating: 5, comment: 'Sample review: made my 6 AM flight easily.', ride_destination: 'DFW International Airport', ride_departure_at: at(-3 * 24 * HOUR), created_at: at(-3 * 24 * HOUR + 4 * HOUR) },
    { id: id(404), ride_id: null, driver_id: P.marcus, rider_id: P.theo, rating: 4, comment: null, ride_destination: 'Downtown Dallas', ride_departure_at: at(-2 * 24 * HOUR), created_at: at(-2 * 24 * HOUR + HOUR) },
  ];

  const ride_conversations = [
    { id: id(501), ride_id: id(205), request_id: id(307), driver_id: P.nia, rider_id: P.visitor, ride_destination: 'DFW International Airport', ride_departure_at: at(7 * HOUR), created_at: at(-4 * HOUR), last_message_at: at(-3 * HOUR) },
    { id: id(502), ride_id: id(201), request_id: id(301), driver_id: P.visitor, rider_id: P.priya, ride_destination: 'NorthPark Center', ride_departure_at: at(26 * HOUR), created_at: at(-3 * HOUR), last_message_at: at(-150 * MINUTE) },
  ];

  const ride_messages = [
    { id: id(601), conversation_id: id(501), sender_id: P.nia, client_message_id: id(701), body: 'Hi! This is a sample chat. I’ll be at Mockingbird Station 10 minutes early.', created_at: at(-4 * HOUR) },
    { id: id(602), conversation_id: id(501), sender_id: P.visitor, client_message_id: id(702), body: 'Sounds good, see you there.', created_at: at(-3 * HOUR) },
    { id: id(603), conversation_id: id(502), sender_id: P.priya, client_message_id: id(703), body: 'Sample message: thanks for accepting! Is the library steps pickup still OK?', created_at: at(-150 * MINUTE) },
  ];

  return { profiles, rides, ride_requests, driver_reviews, ride_conversations, ride_messages };
}

// Canned replies the other person "sends" after the visitor writes, so the
// chat feels alive. Clearly sample text.
export const DEMO_AUTO_REPLIES = [
  'Got it! (This is an automatic sample reply.)',
  'Sounds good, see you at pickup. (Sample reply.)',
  'Thanks for the update! (Sample reply.)',
];
