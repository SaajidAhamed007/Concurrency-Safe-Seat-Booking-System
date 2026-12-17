/**
 * Throughput / latency test: each VU reserves a distinct available seat.
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:3000 -e EVENT_ID=3 \
 *     load-tests/throughput.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const EVENT_ID = Number(__ENV.EVENT_ID || 3);
const VUS = Number(__ENV.VUS || 20);
const DURATION = __ENV.DURATION || '30s';

http.setResponseCallback(http.expectedStatuses(200, 201, 409));

const bookingsCreated = new Counter('bookings_created');
const reservationsCreated = new Counter('reservations_created');
const endToEndLatency = new Trend('booking_e2e_ms', true);

const users = new SharedArray('users', () => [
  { email: 'attendee1@example.com', password: 'Password1!' },
  { email: 'attendee2@example.com', password: 'Password1!' },
  { email: 'attendee3@example.com', password: 'Password1!' },
]);

export const options = {
  scenarios: {
    throughput: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<3000', 'p(99)<5000'],
    http_req_failed: ['rate<0.3'],
    booking_e2e_ms: ['p(95)<5000'],
  },
};

function login(email, password) {
  const res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ email, password }), {
    headers: { 'Content-Type': 'application/json' },
    tags: { endpoint: 'login' },
  });
  if (res.status !== 200) return null;
  return res.json('data.tokens.accessToken');
}

function pickAvailableSeat(token) {
  const res = http.get(`${BASE_URL}/seats/${EVENT_ID}`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { endpoint: 'seats_list' },
  });
  if (res.status !== 200) return null;
  const seats = res.json();
  const available = seats.filter((s) => s.status === 'available');
  if (!available.length) return null;
  // Spread VUs across available seats to reduce intentional contention
  const idx = (__VU + __ITER) % available.length;
  return available[idx].id;
}

export default function () {
  const user = users[(__VU - 1) % users.length];
  const token = login(user.email, user.password);
  if (!token) {
    sleep(0.5);
    return;
  }

  const seatId = pickAvailableSeat(token);
  if (!seatId) {
    sleep(1);
    return;
  }

  const start = Date.now();
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'Idempotency-Key': `thr-lock-${__VU}-${__ITER}-${Date.now()}-${Math.random()}`,
  };

  const lockRes = http.post(
    `${BASE_URL}/seats/lock`,
    JSON.stringify({ event_id: EVENT_ID, seat_ids: [seatId] }),
    { headers, tags: { endpoint: 'seats_lock' } }
  );

  check(lockRes, {
    'lock ok or conflict': (r) => r.status === 201 || r.status === 409,
  });

  if (lockRes.status !== 201) {
    sleep(0.2);
    return;
  }

  reservationsCreated.add(1);
  const reservationId = lockRes.json('data.reservationId');

  const payRes = http.post(
    `${BASE_URL}/payments`,
    JSON.stringify({ reservation_id: reservationId }),
    {
      headers: {
        ...headers,
        'Idempotency-Key': `thr-pay-${__VU}-${__ITER}-${Date.now()}-${Math.random()}`,
      },
      tags: { endpoint: 'payments' },
    }
  );

  if (payRes.status !== 201) {
    sleep(0.2);
    return;
  }

  const completeRes = http.post(
    `${BASE_URL}/payments/complete`,
    JSON.stringify({ payment_id: payRes.json('data.payment_id') }),
    {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      tags: { endpoint: 'payments_complete' },
    }
  );

  endToEndLatency.add(Date.now() - start);

  if (completeRes.status === 200 && completeRes.json('data.booking.id')) {
    bookingsCreated.add(1);
  }

  sleep(0.3);
}

export function handleSummary(data) {
  const summary = {
    test: 'throughput',
    timestamp: new Date().toISOString(),
    params: { BASE_URL, EVENT_ID, VUS, DURATION },
    metrics: {
      bookings_created: data.metrics.bookings_created?.values?.count ?? 0,
      reservations_created: data.metrics.reservations_created?.values?.count ?? 0,
      http_reqs: data.metrics.http_reqs?.values?.count ?? 0,
      http_req_failed_rate: data.metrics.http_req_failed?.values?.rate ?? 0,
      http_req_duration_avg_ms: data.metrics.http_req_duration?.values?.avg ?? 0,
      http_req_duration_p50_ms: data.metrics.http_req_duration?.values['p(50)'] ?? 0,
      http_req_duration_p95_ms: data.metrics.http_req_duration?.values['p(95)'] ?? 0,
      http_req_duration_p99_ms: data.metrics.http_req_duration?.values['p(99)'] ?? 0,
      http_req_duration_max_ms: data.metrics.http_req_duration?.values?.max ?? 0,
      booking_e2e_avg_ms: data.metrics.booking_e2e_ms?.values?.avg ?? 0,
      booking_e2e_p95_ms: data.metrics.booking_e2e_ms?.values['p(95)'] ?? 0,
      booking_e2e_max_ms: data.metrics.booking_e2e_ms?.values?.max ?? 0,
      iterations: data.metrics.iterations?.values?.count ?? 0,
      iteration_duration_avg_ms: data.metrics.iteration_duration?.values?.avg ?? 0,
      data_received_bytes: data.metrics.data_received?.values?.count ?? 0,
      vus_max: data.metrics.vus_max?.values?.max ?? VUS,
    },
  };

  return {
    'load-tests/results/throughput-summary.json': JSON.stringify(summary, null, 2),
    stdout: `
=== Throughput Results ===
VUs: ${VUS}  Duration: ${DURATION}  Event: ${EVENT_ID}
Reservations: ${summary.metrics.reservations_created}
Bookings:     ${summary.metrics.bookings_created}
HTTP reqs:    ${summary.metrics.http_reqs}
Fail rate:    ${(summary.metrics.http_req_failed_rate * 100).toFixed(2)}%
HTTP p50:     ${summary.metrics.http_req_duration_p50_ms.toFixed(2)} ms
HTTP p95:     ${summary.metrics.http_req_duration_p95_ms.toFixed(2)} ms
HTTP p99:     ${summary.metrics.http_req_duration_p99_ms.toFixed(2)} ms
E2E avg:      ${summary.metrics.booking_e2e_avg_ms.toFixed(2)} ms
E2E p95:      ${summary.metrics.booking_e2e_p95_ms.toFixed(2)} ms
`,
  };
}
