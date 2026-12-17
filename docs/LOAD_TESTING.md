# Load Testing & Metrics

This document describes how to verify concurrency correctness and collect performance metrics for the seat booking system using [k6](https://k6.io/).

## Goals

| Scenario | Question answered | Pass criteria |
|---|---|---|
| Same-seat race | Can two users book one seat? | `successful_bookings <= 1` |
| Throughput | How fast is reserve → pay → confirm? | p95 HTTP &lt; 3s, p95 e2e &lt; 5s |

These map to the README **Concurrency Testing** acceptance criteria.

## Prerequisites

1. PostgreSQL + Redis running (`docker compose up -d`)
2. Backend API on `http://localhost:3000` (`cd backend && npm run dev`)
3. Seeded users (`attendee1@example.com` … `attendee3@example.com` / `Password1!`)
4. [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) installed

```bash
# Verify health and pick an available seat
curl -s http://localhost:3000/health
curl -s http://localhost:3000/seats/3 | jq '[.[] | select(.status=="available") | {id, seat_number}] | .[0]'
```

## Test scripts

| Script | Path | Description |
|---|---|---|
| Concurrent seat race | `load-tests/concurrent-seat.js` | N VUs, one iteration each, same `SEAT_ID` |
| Throughput | `load-tests/throughput.js` | Constant VUs booking distinct available seats |

Results are written to `load-tests/results/*.json`.

## Run: concurrent seat race

```bash
mkdir -p load-tests/results

# Replace SEAT_ID with a currently available seat for event 3
export PATH="$HOME/.local/bin:$PATH"

k6 run \
  -e BASE_URL=http://localhost:3000 \
  -e EVENT_ID=3 \
  -e SEAT_ID=<available-seat-id> \
  -e VUS=50 \
  load-tests/concurrent-seat.js
```

### Metrics collected

| Metric | Meaning |
|---|---|
| `successful_bookings` | Confirmed bookings for the contested seat (must be ≤ 1) |
| `seat_conflicts` | Expected 409 / ownership failures under contention |
| `lock_latency_ms` | Time for `POST /seats/lock` |
| `payment_latency_ms` | Time for `POST /payments` |
| `complete_latency_ms` | Time for `POST /payments/complete` |
| `http_req_duration` | Built-in k6 latency (avg / p95 / max) |
| `http_req_failed` | Built-in failure rate |

## Run: throughput

```bash
k6 run \
  -e BASE_URL=http://localhost:3000 \
  -e EVENT_ID=3 \
  -e VUS=20 \
  -e DURATION=30s \
  load-tests/throughput.js
```

### Metrics collected

| Metric | Meaning |
|---|---|
| `reservations_created` | Successful Redis+Postgres reservations |
| `bookings_created` | Confirmed bookings after payment |
| `booking_e2e_ms` | Full lock → pay → complete latency |
| `http_req_duration` p50/p95/p99 | Request latency distribution |

## Interpreting results

**Correctness race**

- `successful_bookings == 1` → Redis lock + Postgres `FOR UPDATE` held the invariant.
- `successful_bookings == 0` → all racers lost the lock (possible if the seat was already booked); re-run with a fresh available seat.
- `successful_bookings > 1` → **failure** — double booking.

**Throughput**

- Rising `http_req_failed` with load usually means seats exhausted or lock contention — reseed or use a larger event inventory.
- Compare `booking_e2e_ms` p95 against product SLOs.

## Architecture under test

```text
k6 VUs ──► Express API ──► Redis (NX locks)
                 │
                 └──► PostgreSQL (FOR UPDATE + constraints)
```

Redis reduces contention; PostgreSQL remains the source of truth for allocation.

## Local development notes

- Seed passwords: `Password1!`
- Default event for tests: **Indie Music Night** (`EVENT_ID=3`, 40 seats)
- After many throughput runs, seats may all be `booked`. Reset with:

```bash
docker compose down -v && docker compose up -d
# wait for healthy, then restart backend
```

Or expire/cancel bookings via SQL / cancel API for targeted seats.

## Latest recorded run

See [LOAD_TEST_RESULTS.md](./LOAD_TEST_RESULTS.md) for measured metrics from the last local k6 execution (50-VU same-seat race + 20-VU / 30s throughput).
