/**
 * Correctness load test: many VUs race for the SAME seat.
 * Acceptance: at most one successful booking.
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:3000 -e EVENT_ID=3 -e SEAT_ID=96 \
 *     --summary-export=load-tests/results/concurrent-seat-summary.json \
 *     load-tests/concurrent-seat.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const EVENT_ID = Number(__ENV.EVENT_ID || 3);
const SEAT_ID = Number(__ENV.SEAT_ID || 96);
const VUS = Number(__ENV.VUS || 50);

// 409 Conflict is an expected correctness signal under contention
http.setResponseCallback(http.expectedStatuses(200, 201, 409));

const successfulBookings = new Counter('successful_bookings');
const seatConflicts = new Counter('seat_conflicts');
const lockFailures = new Counter('lock_failures');
const paymentFailures = new Counter('payment_failures');
const bookingCorrectness = new Rate('booking_correctness_pass');
const lockLatency = new Trend('lock_latency_ms', true);
const paymentLatency = new Trend('payment_latency_ms', true);
const completeLatency = new Trend('complete_latency_ms', true);

const users = new SharedArray('users', () => [
  { email: 'attendee1@example.com', password: 'Password1!' },
  { email: 'attendee2@example.com', password: 'Password1!' },
  { email: 'attendee3@example.com', password: 'Password1!' },
]);

export const options = {
  scenarios: {
    race_same_seat: {
      executor: 'shared-iterations',
      vus: VUS,
      iterations: VUS,
      maxDuration: '2m',
      gracefulStop: '30s',
    },
  },
  thresholds: {
    // Correctness: at most one winner for the contested seat
    successful_bookings: ['count<=1'],
    // 409s are expected; only unexpected 5xx/timeouts should stay low
    http_req_failed: ['rate<0.2'],
    lock_latency_ms: ['p(95)<3000'],
  },
};

function login(email, password) {
  const res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ email, password }), {
    headers: { 'Content-Type': 'application/json' },
    tags: { endpoint: 'login' },
  });
  check(res, { 'login 200': (r) => r.status === 200 });
  if (res.status !== 200) return null;
  return res.json('data.tokens.accessToken');
}

/** Pre-authenticate to avoid login stampede drowning the race. */
export function setup() {
  const tokens = users.map((u) => {
    let token = null;
    for (let i = 0; i < 5 && !token; i++) {
      token = login(u.email, u.password);
      if (!token) sleep(0.3);
    }
    return token;
  });
  if (tokens.some((t) => !t)) {
    throw new Error('Failed to authenticate seeded users during setup');
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  if (!token) {
    bookingCorrectness.add(false);
    return;
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'Idempotency-Key': `lock-${__VU}-${__ITER}-${Date.now()}-${Math.random()}`,
  };

  const lockStart = Date.now();
  const lockRes = http.post(
    `${BASE_URL}/seats/lock`,
    JSON.stringify({ event_id: EVENT_ID, seat_ids: [SEAT_ID] }),
    { headers, tags: { endpoint: 'seats_lock' } }
  );
  lockLatency.add(Date.now() - lockStart);

  if (lockRes.status === 409) {
    seatConflicts.add(1);
    bookingCorrectness.add(true); // expected under contention
    return;
  }

  if (lockRes.status !== 201) {
    lockFailures.add(1);
    bookingCorrectness.add(false);
    return;
  }

  const reservationId = lockRes.json('data.reservationId');
  const payHeaders = {
    ...headers,
    'Idempotency-Key': `pay-${__VU}-${__ITER}-${Date.now()}-${Math.random()}`,
  };

  const payStart = Date.now();
  const payRes = http.post(
    `${BASE_URL}/payments`,
    JSON.stringify({ reservation_id: reservationId }),
    { headers: payHeaders, tags: { endpoint: 'payments' } }
  );
  paymentLatency.add(Date.now() - payStart);

  if (payRes.status !== 201) {
    paymentFailures.add(1);
    bookingCorrectness.add(false);
    return;
  }

  const paymentId = payRes.json('data.payment_id');
  const completeStart = Date.now();
  const completeRes = http.post(
    `${BASE_URL}/payments/complete`,
    JSON.stringify({ payment_id: paymentId }),
    {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      tags: { endpoint: 'payments_complete' },
    }
  );
  completeLatency.add(Date.now() - completeStart);

  const booked =
    completeRes.status === 200 &&
    completeRes.json('data.booking') &&
    completeRes.json('data.booking.id');

  if (booked) {
    successfulBookings.add(1);
    bookingCorrectness.add(true);
  } else if (completeRes.status === 409 || completeRes.json('data.refundRequired')) {
    seatConflicts.add(1);
    bookingCorrectness.add(true);
  } else {
    paymentFailures.add(1);
    bookingCorrectness.add(false);
  }

  sleep(0.05);
}

export function handleSummary(data) {
  const summary = {
    test: 'concurrent-seat',
    timestamp: new Date().toISOString(),
    params: { BASE_URL, EVENT_ID, SEAT_ID, VUS },
    metrics: {
      successful_bookings: data.metrics.successful_bookings?.values?.count ?? 0,
      seat_conflicts: data.metrics.seat_conflicts?.values?.count ?? 0,
      lock_failures: data.metrics.lock_failures?.values?.count ?? 0,
      payment_failures: data.metrics.payment_failures?.values?.count ?? 0,
      http_reqs: data.metrics.http_reqs?.values?.count ?? 0,
      http_req_failed_rate: data.metrics.http_req_failed?.values?.rate ?? 0,
      http_req_duration_avg_ms: data.metrics.http_req_duration?.values?.avg ?? 0,
      http_req_duration_p95_ms: data.metrics.http_req_duration?.values['p(95)'] ?? 0,
      http_req_duration_max_ms: data.metrics.http_req_duration?.values?.max ?? 0,
      lock_latency_avg_ms: data.metrics.lock_latency_ms?.values?.avg ?? 0,
      lock_latency_p95_ms: data.metrics.lock_latency_ms?.values['p(95)'] ?? 0,
      payment_latency_avg_ms: data.metrics.payment_latency_ms?.values?.avg ?? 0,
      complete_latency_avg_ms: data.metrics.complete_latency_ms?.values?.avg ?? 0,
      iterations: data.metrics.iterations?.values?.count ?? 0,
      vus_max: data.metrics.vus_max?.values?.max ?? VUS,
    },
    thresholds: data.root_group ? undefined : undefined,
    checks: data.root_group,
    passed:
      (data.metrics.successful_bookings?.values?.count ?? 0) <= 1 &&
      (data.metrics.successful_bookings?.values?.count ?? 0) >= 0,
  };

  return {
    'load-tests/results/concurrent-seat-summary.json': JSON.stringify(summary, null, 2),
    stdout: textReport(summary, data),
  };
}

function textReport(summary, data) {
  const m = summary.metrics;
  const thresholdPass = Object.entries(data.thresholds || {})
    .map(([k, v]) => `  ${k}: ${v.ok ? 'PASS' : 'FAIL'}`)
    .join('\n');

  return `
=== Concurrent Seat Race Results ===
Params: event=${summary.params.EVENT_ID} seat=${summary.params.SEAT_ID} vus=${summary.params.VUS}
Successful bookings: ${m.successful_bookings}  (must be <= 1)
Seat conflicts:      ${m.seat_conflicts}
Lock failures:       ${m.lock_failures}
Payment failures:    ${m.payment_failures}
HTTP requests:       ${m.http_reqs}
HTTP fail rate:      ${(m.http_req_failed_rate * 100).toFixed(2)}%
HTTP duration avg:   ${m.http_req_duration_avg_ms.toFixed(2)} ms
HTTP duration p95:   ${m.http_req_duration_p95_ms.toFixed(2)} ms
Lock latency avg:    ${m.lock_latency_avg_ms.toFixed(2)} ms
Lock latency p95:    ${m.lock_latency_p95_ms.toFixed(2)} ms
Payment latency avg: ${m.payment_latency_avg_ms.toFixed(2)} ms
Complete latency avg:${m.complete_latency_avg_ms.toFixed(2)} ms
Thresholds:
${thresholdPass || '  (see k6 output)'}
`;
}
