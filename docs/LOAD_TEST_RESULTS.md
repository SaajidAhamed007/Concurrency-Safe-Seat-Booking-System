# Load Test Results

Collected locally against a single Express API instance backed by Docker Postgres + Redis.

| Field | Value |
|---|---|
| Date (UTC) | 2026-12-17 |
| API | `http://localhost:3000` |
| Event under test | Indie Music Night (`event_id=3`, 40 seats) |
| Tool | k6 v0.57.0 |
| Raw JSON | `load-tests/results/*.json` |

---

## 1. Concurrent same-seat race (correctness)

**Command**

```bash
k6 run -e EVENT_ID=3 -e SEAT_ID=95 -e VUS=50 load-tests/concurrent-seat.js
```

**Scenario:** 50 virtual users, 50 shared iterations, all targeting seat `95`.

| Metric | Value | Notes |
|---|---|---|
| Successful bookings | **1** | Pass — at most one allocation |
| Seat conflicts (409) | 49 | Expected under contention |
| Lock failures | 0 | |
| Payment failures | 0 | |
| HTTP requests | 55 | Includes setup logins |
| HTTP failure rate | **0%** | 409 treated as expected |
| HTTP duration avg | 104.07 ms | |
| HTTP duration p95 | 151.23 ms | |
| HTTP duration max | 179.64 ms | |
| Lock latency avg | 105.52 ms | `POST /seats/lock` |
| Lock latency p95 | 150.10 ms | |
| Payment latency avg | 30.00 ms | Winner only |
| Complete latency avg | 34.00 ms | Winner only |
| DB check | `booking_seats` count for seat 95 = **1** | Confirmed |

**Verdict:** PASS — Redis `SET NX` + Postgres `FOR UPDATE` preserved the single-allocation invariant.

---

## 2. Throughput (reserve → pay → confirm)

**Command**

```bash
k6 run -e EVENT_ID=3 -e VUS=20 -e DURATION=30s load-tests/throughput.js
```

**Scenario:** 20 constant VUs for 30s; each iteration picks an available seat.

| Metric | Value | Notes |
|---|---|---|
| Reservations created | 38 | |
| Bookings created | **38** | All successful reservations confirmed |
| HTTP requests | 502 | |
| HTTP failure rate | **0%** | |
| HTTP duration avg | 942.77 ms | Includes seat-list polling when inventory depletes |
| HTTP duration p95 | 2574.65 ms | Under 3s threshold |
| HTTP duration max | 2988.31 ms | |
| Booking e2e avg | 672.89 ms | lock → pay → complete |
| Booking e2e p95 | 2239.00 ms | Under 5s threshold |
| Booking e2e max | 2361.00 ms | |
| Iterations | 182 | Includes no-op loops after seats exhausted |
| Data received | ~1.1 MB | |

**Post-run DB state (event 3)**

| Entity | Count |
|---|---|
| Seats booked | 40 / 40 |
| Bookings | 40 |
| Tickets | 40 |

**Verdict:** PASS — inventory sold out without double allocation; p95 e2e &lt; 5s.

---

## Observations

1. **Pre-auth in setup** avoids login stampedes that previously exhausted the Postgres pool (`connection timeout` at 50 concurrent logins).
2. **409 Conflict is expected** during races; k6 is configured with `expectedStatuses(200, 201, 409)` so conflicts are not counted as HTTP failures.
3. **Pool sizing** (`DB_POOL_MAX=40`) matters under concurrency; defaults that are too small fail closed with timeouts rather than double-booking.
4. After throughput exhausts an event, reset with `docker compose down -v && docker compose up -d` (or free seats via cancel/SQL) before re-running.

## How to reproduce

See [LOAD_TESTING.md](./LOAD_TESTING.md).
