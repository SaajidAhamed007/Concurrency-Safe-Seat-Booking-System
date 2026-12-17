/**
 * k6 concurrency acceptance: many users race for the same seat → at most one booking.
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:3000 -e EVENT_ID=1 -e SEAT_ID=1 load-tests/concurrent-seat.js
 *
 * Prerequisites: seeded users attendee1..3 with password Password1!, published event + seats.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
// Default: Indie Music Night (event 3). Pass SEAT_ID of an available seat.
const EVENT_ID = Number(__ENV.EVENT_ID || 3);
const SEAT_ID = Number(__ENV.SEAT_ID || 87);

const successBookings = new Counter('successful_bookings');
const conflicts = new Counter('seat_conflicts');

const users = new SharedArray('users', () => [
  { email: 'attendee1@example.com', password: 'Password1!' },
  { email: 'attendee2@example.com', password: 'Password1!' },
  { email: 'attendee3@example.com', password: 'Password1!' },
]);

export const options = {
  vus: 20,
  duration: '15s',
  thresholds: {
    successful_bookings: ['count<=1'],
  },
};

function login(email, password) {
  const res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ email, password }), {
    headers: { 'Content-Type': 'application/json' },
  });
  if (res.status !== 200) return null;
  return res.json('data.tokens.accessToken');
}

export default function () {
  const user = users[__VU % users.length];
  const token = login(user.email, user.password);
  if (!token) {
    sleep(0.2);
    return;
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'Idempotency-Key': `${__VU}-${__ITER}-${Date.now()}`,
  };

  const lockRes = http.post(
    `${BASE_URL}/seats/lock`,
    JSON.stringify({ event_id: EVENT_ID, seat_ids: [SEAT_ID] }),
    { headers }
  );

  if (lockRes.status === 409) {
    conflicts.add(1);
    return;
  }

  if (lockRes.status !== 201) {
    return;
  }

  const reservationId = lockRes.json('data.reservationId');
  const payHeaders = { ...headers, 'Idempotency-Key': `pay-${__VU}-${__ITER}-${Date.now()}` };

  const payRes = http.post(
    `${BASE_URL}/payments`,
    JSON.stringify({ reservation_id: reservationId }),
    { headers: payHeaders }
  );

  if (payRes.status !== 201) {
    return;
  }

  const paymentId = payRes.json('data.payment_id');
  const completeRes = http.post(
    `${BASE_URL}/payments/complete`,
    JSON.stringify({ payment_id: paymentId }),
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );

  if (completeRes.status === 200 && completeRes.json('data.booking.id')) {
    successBookings.add(1);
  } else if (completeRes.status >= 400) {
    conflicts.add(1);
  }
}
