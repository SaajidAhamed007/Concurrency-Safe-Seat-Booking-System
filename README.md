# Concurrency-Safe Seat Booking System

A distributed seat booking system designed to prevent double bookings, maintain transactional consistency, and handle high-concurrency reservation workloads using Node.js, PostgreSQL, Redis, and React.

The architecture focuses on distributed coordination, atomic transactions, fault tolerance, idempotency, and horizontal scalability.

---

## Problem Statement

High-traffic ticketing and reservation platforms face several engineering challenges:

- Multiple users attempting to reserve the same seat simultaneously.
- Race conditions during concurrent booking operations.
- Inconsistent seat availability across application instances.
- Temporary reservation management and automatic expiration.
- Payment failures and duplicate payment requests.
- Database lock contention during peak traffic.
- Maintaining consistency between distributed caches and persistent storage.

The system addresses these challenges through Redis-based distributed coordination and PostgreSQL-backed transactional guarantees.

---

## System Architecture

```mermaid
flowchart TD
    C[React Client] --> LB[Load Balancer]

    LB --> A[Express API Instance 1]
    LB --> B[Express API Instance 2]
    LB --> E[Express API Instance N]

    A --> R[(Redis)]
    B --> R
    E --> R

    A --> D[(PostgreSQL)]
    B --> D
    E --> D

    A --> P[Payment Gateway]
    B --> P
    E --> P

    P -->|Signed Webhooks| LB
```

The architecture follows a horizontally scalable modular monolith design, separating temporary coordination from durable transactional state.

| Component | Responsibility |
|---|---|
| React | Event discovery, seat selection and checkout |
| Load Balancer | Traffic distribution across backend instances |
| Express.js | Authentication, reservation and booking orchestration |
| Redis | Distributed locking, temporary reservations and caching |
| PostgreSQL | Persistent storage and transactional consistency |
| Payment Gateway | Payment processing and webhook notifications |

---

## Core Features

### 1. Distributed Seat Locking

Redis provides distributed coordination across multiple backend instances.

Seat locks are acquired using atomic Redis operations:

```redis
SET seat:lock:{eventId}:{seatId} {reservationToken} NX EX 300
```

- `NX` ensures that the lock is acquired only if it does not exist.
- `EX` defines a five-minute lock expiration period.
- A unique reservation token identifies the lock owner.
- Atomic compare-and-delete operations prevent unauthorized lock release.
- Automatic expiration prevents abandoned locks from remaining indefinitely.

Lock release is performed using a Lua script:

```lua
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
end

return 0
```

This prevents an expired lock holder from accidentally releasing a lock acquired by another user.

### 2. Atomic Multi-Seat Reservation

Users can reserve multiple seats within a single booking operation.

The reservation workflow follows all-or-nothing semantics:

- Acquire locks for all requested seats.
- Validate seat availability.
- Persist the reservation atomically in PostgreSQL.
- Release acquired locks if any reservation step fails.

Partial reservations are not committed.

### 3. Transactional Booking Confirmation

PostgreSQL serves as the authoritative source of truth for booking and seat allocation.

Booking confirmation uses pessimistic row-level locking:

```sql
SELECT id, status
FROM seats
WHERE event_id = $1
AND id = ANY($2)
ORDER BY id
FOR UPDATE;
```

The booking transaction:

1. Acquires row-level locks.
2. Validates reservation ownership and expiration.
3. Verifies seat availability.
4. Creates the booking record.
5. Updates seat allocation status.
6. Persists booking details.
7. Commits the transaction.

If any operation fails, the entire transaction is rolled back.

Database constraints enforce the invariant that a seat cannot have more than one active allocation.

### 4. Double-Booking Prevention

The architecture uses multiple layers of concurrency protection.

| Layer | Mechanism |
|---|---|
| Coordination | Redis atomic distributed locks |
| Transaction | PostgreSQL row-level locking |
| Persistence | Database-enforced allocation constraints |
| Application | Reservation ownership and expiry validation |
| Request | Persistent idempotency keys |

Redis reduces contention, while PostgreSQL provides the final correctness guarantee.

### 5. Deadlock Mitigation

Concurrent transactions requesting overlapping sets of seats can introduce database deadlocks.

The system design mitigates this through:

- Deterministic seat-ID ordering.
- Short-lived database transactions.
- Consistent lock acquisition order.
- Safe retries for transient transaction failures.
- Avoiding external network calls inside database transactions.

### 6. Idempotency

Reservation, booking and payment operations use idempotency keys to prevent duplicate effects during network failures and request retries.

```http
POST /bookings/confirm
Authorization: Bearer <access_token>
Idempotency-Key: <unique-request-id>
```

Idempotency keys and operation outcomes are persisted using database uniqueness constraints.

Repeated requests with the same key and payload return the recorded outcome without creating duplicate bookings. Requests that reuse a key with a different payload are rejected.

---

## Booking Workflow

```mermaid
sequenceDiagram
    actor U as User
    participant A as Booking API
    participant R as Redis
    participant D as PostgreSQL
    participant P as Payment Gateway

    U->>A: Request seat reservation
    A->>A: Validate JWT and request
    A->>R: Acquire distributed locks

    alt Locks acquired
        A->>D: Validate and persist reservation
        D-->>A: Reservation ID and expiry
        A-->>U: Reservation successful

        U->>A: Initiate payment
        A->>P: Create payment request
        P-->>U: Payment interface
        P->>A: Signed payment webhook

        A->>D: Begin transaction
        A->>D: Acquire row-level locks
        A->>D: Validate reservation and payment

        alt Valid reservation and successful payment
            A->>D: Create booking and allocate seats
            A->>D: Commit transaction
            A->>R: Invalidate seat cache
            A->>R: Release owned locks
            U->>A: Retrieve booking status
            A-->>U: Booking confirmed
        else Invalid or expired reservation
            A->>D: Rollback transaction
            A->>R: Release owned locks
            A->>P: Reconcile or refund payment
        end

    else Lock acquisition failed
        A-->>U: 409 Conflict
    end
```

---

## Seat State Management

```mermaid
stateDiagram-v2
    [*] --> Available

    Available --> Reserved: Reservation acquired

    Reserved --> Available: Reservation expired
    Reserved --> Available: Payment failed
    Reserved --> Available: Reservation cancelled

    Reserved --> Booked: Payment verified and booking committed

    Booked --> Available: Approved cancellation if resale permitted
```

| State | Description |
|---|---|
| Available | Seat is eligible for reservation |
| Reserved | Seat is temporarily held by a user |
| Booked | Seat has been successfully allocated |

Reservation expiration is validated against durable database timestamps.

Redis TTL assists temporary coordination, while PostgreSQL prevents expired reservations from being confirmed.

---

## Payment Processing

Payment and booking states are maintained independently to handle asynchronous payment processing and external service failures.

```mermaid
stateDiagram-v2
    [*] --> Pending

    Pending --> Processing
    Processing --> Successful
    Processing --> Failed

    Successful --> RefundPending: Booking cannot be confirmed
    RefundPending --> Refunded
```

The payment architecture includes:

- Idempotent payment initiation.
- Payment transaction identifiers.
- Signed webhook verification.
- Duplicate webhook detection.
- Payment status reconciliation.
- Refund processing.
- Recovery from delayed payment notifications.

Database transactions are never kept open while waiting for payment gateway responses.

---

## Failure Handling and Recovery

| Failure Scenario | Recovery Strategy |
|---|---|
| Seat already reserved | Return HTTP 409 Conflict |
| Partial lock acquisition | Release acquired locks using ownership tokens |
| Reservation expiration | Reject stale confirmation and expire reservation |
| Payment failure | Cancel reservation and release locks |
| Late successful payment | Reconcile or refund payment |
| Database transaction failure | Rollback transaction |
| Database deadlock | Retry transaction safely |
| Duplicate booking request | Return recorded idempotent outcome |
| Duplicate payment webhook | Deduplicate using persistent event identifiers |
| Redis unavailable | Fail closed for lock-dependent reservations |
| Cache invalidation failure | Retry invalidation and rely on bounded TTL |
| Backend instance failure | Recover using durable reservation and payment state |

---

## Caching Strategy

The architecture follows the cache-aside pattern using Redis.

```mermaid
flowchart TD
    A[Seat Availability Request] --> B{Redis Cache Hit?}

    B -->|Yes| C[Return Cached Availability]
    B -->|No| D[Query PostgreSQL]

    D --> E[Populate Redis Cache]
    E --> F[Return Availability]
```

### Cache Invalidation

```mermaid
flowchart LR
    A[Booking Transaction] --> B[PostgreSQL Commit]
    B --> C[Invalidate Redis Cache]
    C --> D[Subsequent Cache Miss]
    D --> E[Fetch Updated Availability]
```

Caching principles:

- Event-level seat availability caching.
- Bounded cache expiration.
- Invalidation after successful database commits.
- Retryable cache invalidation.
- Avoidance of blocking Redis KEYS operations.
- Database validation before reservation and confirmation.

Cached seat availability is advisory and is never used as the final authority for booking decisions.

---

## Authentication and Authorization

The authentication architecture uses JWT-based access and refresh tokens.

- Password hashing using bcrypt.
- Short-lived access tokens.
- Refresh tokens stored in HTTP-only cookies.
- Authentication middleware for protected endpoints.
- Role-based access control.
- Resource ownership validation.
- Request payload validation.
- Environment-based secret management.

User identity is derived from verified JWT claims rather than client-supplied user identifiers.

---

## Database Design

```mermaid
erDiagram
    USERS ||--o{ BOOKINGS : creates
    USERS ||--o{ RESERVATIONS : holds

    EVENTS ||--o{ SEAT_TIERS : contains
    EVENTS ||--o{ SEATS : contains
    EVENTS ||--o{ BOOKINGS : receives
    EVENTS ||--o{ RESERVATIONS : receives

    SEAT_TIERS ||--o{ SEATS : categorizes

    RESERVATIONS ||--o{ RESERVATION_SEATS : contains
    SEATS ||--o{ RESERVATION_SEATS : reserved_in

    BOOKINGS ||--o{ BOOKING_SEATS : contains
    SEATS ||--o{ BOOKING_SEATS : allocated_in

    BOOKINGS ||--o{ TRANSACTIONS : associated_with
    BOOKINGS ||--o{ TICKETS : generates
```

### Core Entities

| Entity | Responsibility |
|---|---|
| Users | User accounts and authentication |
| Events | Event information |
| Seat Tiers | Seat categories and pricing |
| Seats | Seat inventory and allocation state |
| Reservations | Temporary reservation ownership and expiry |
| Reservation Seats | Seats associated with a reservation |
| Bookings | Confirmed booking information |
| Booking Seats | Seats allocated to a booking |
| Transactions | Payment and refund records |
| Tickets | Generated ticket information |

Database integrity is maintained using:

- Primary and foreign key constraints.
- Unique constraints.
- Transactional state transitions.
- Indexed event and seat identifiers.
- Persistent idempotency records.
- Active seat allocation constraints.

---

## API Design

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/auth/signup` | Register a user |
| POST | `/auth/login` | Authenticate a user |
| POST | `/auth/refresh` | Refresh access token |
| POST | `/auth/logout` | Terminate session |
| GET | `/auth/me` | Retrieve authenticated user |

### Events

| Method | Endpoint | Description |
|---|---|---|
| GET | `/events` | Retrieve available events |
| GET | `/events/:id` | Retrieve event details |

### Seats

| Method | Endpoint | Description |
|---|---|---|
| GET | `/seats/:eventId` | Retrieve seat availability |
| POST | `/seats/lock` | Reserve selected seats |

### Bookings

| Method | Endpoint | Description |
|---|---|---|
| POST | `/bookings/confirm` | Confirm reservation |
| GET | `/bookings/:id` | Retrieve booking details |
| POST | `/bookings/:id/cancel` | Cancel eligible booking |

### Payments

| Method | Endpoint | Description |
|---|---|---|
| POST | `/payments` | Initiate payment |
| POST | `/payments/webhook` | Process payment notifications |
| GET | `/payments/:id` | Retrieve payment status |

---

## Horizontal Scalability

The backend architecture supports multiple stateless API instances behind a load balancer.

```mermaid
flowchart TD
    U1[User 1] --> LB[Load Balancer]
    U2[User 2] --> LB
    U3[User N] --> LB

    LB --> A[API Instance 1]
    LB --> B[API Instance 2]
    LB --> C[API Instance N]

    A --> R[(Shared Redis)]
    B --> R
    C --> R

    A --> D[(PostgreSQL)]
    B --> D
    C --> D
```

Scalability principles:

- Stateless backend instances.
- Shared distributed coordination.
- Database connection pooling.
- Redis-based caching.
- Short-lived database transactions.
- Deterministic lock acquisition.
- Independent scaling of application instances.
- No dependency on process-local mutexes.

---

## Concurrency Testing

Load-test scripts, how to run them, and the latest measured metrics live in:

- [docs/LOAD_TESTING.md](docs/LOAD_TESTING.md) — how to run k6 scenarios
- [docs/LOAD_TEST_RESULTS.md](docs/LOAD_TEST_RESULTS.md) — recorded race + throughput results

The following scenarios define the system's correctness acceptance criteria.

| Test Scenario | Expected Outcome |
|---|---|
| 1,000 concurrent users requesting the same seat | At most one confirmed allocation |
| Concurrent overlapping multi-seat requests | No partial committed reservations |
| Multiple confirmation requests with the same idempotency key | No duplicate booking effects |
| Lock expiration followed by reacquisition | Previous owner cannot release the new lock |
| Concurrent requests across multiple API instances | Booking invariants preserved |
| Payment success after reservation expiration | No invalid seat allocation |
| Database transaction failure during booking | No partially committed booking |
| Redis failure during reservation | No double booking |
| Duplicate payment webhook | No duplicate payment or booking effects |

Performance evaluation focuses on throughput, response latency, lock contention, transaction failures and booking correctness under concurrent workloads.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express.js |
| Database | PostgreSQL |
| Distributed Coordination | Redis, ioredis |
| Atomic Lock Operations | Lua |
| Authentication | JWT, bcrypt |
| Containerization | Docker, Docker Compose |
| Traffic Distribution | Load Balancer |
| Load Testing | k6 |

---

## Project Structure

```text
Concurrency-Safe-Seat-Booking-System/
│
├── backend/
│   ├── db/
│   └── src/
│       ├── controller/
│       ├── routes/
│       ├── middleware/
│       ├── services/
│       ├── utils/
│       └── server.js
│
├── frontend/
│   └── src/
│
└── README.md
```

---

## Local Development

### Prerequisites

- Node.js
- npm
- PostgreSQL
- Redis

### Clone the Repository

```bash
git clone https://github.com/SaajidAhamed007/Concurrency-Safe-Seat-Booking-System.git

cd Concurrency-Safe-Seat-Booking-System
```

### Infrastructure (PostgreSQL + Redis)

```bash
docker compose up -d
```

This starts Postgres (applies `backend/db/schema.sql` and `seeds.sql` on first boot) and Redis.

Seeded login: `attendee1@example.com` / `Password1!`

### Backend Setup

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

### Frontend Setup

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

### Concurrency load test (optional)

See [docs/LOAD_TESTING.md](docs/LOAD_TESTING.md) for full metrics guidance.

```bash
mkdir -p load-tests/results
# Pick an available seat: curl -s http://localhost:3000/seats/3 | jq '.[] | select(.status=="available") | .id' | head -1
k6 run -e EVENT_ID=3 -e SEAT_ID=<available-seat-id> -e VUS=50 load-tests/concurrent-seat.js
k6 run -e EVENT_ID=3 -e VUS=20 -e DURATION=30s load-tests/throughput.js
```

---

## Engineering Concepts

- Distributed Systems
- Distributed Locking
- Mutual Exclusion
- Race Condition Prevention
- Pessimistic Concurrency Control
- Database Row-Level Locking
- ACID Transactions
- Deadlock Mitigation
- Idempotency
- Cache-Aside Architecture
- Cache Invalidation
- Transactional Consistency
- Payment Orchestration
- Failure Recovery
- Horizontal Scalability
- Connection Pooling
- Load Testing
- System Observability

---

## Design Principles

- PostgreSQL is the authoritative source of truth.
- Redis is a coordination and performance optimization layer.
- Correctness takes priority over cached availability.
- Distributed locks must have explicit ownership.
- Booking operations must be atomic and idempotent.
- External service failures must not compromise database consistency.
- Horizontal scaling must preserve concurrency guarantees.
- Performance claims must be supported by reproducible benchmarks.

---

## Future Enhancements

### Observability and Monitoring

- Prometheus integration for application and infrastructure metrics.
- Grafana dashboards for real-time system monitoring.
- Request throughput and P50, P95, P99 latency tracking.
- Distributed lock contention monitoring.
- Database connection pool utilization monitoring.
- Redis cache hit and miss ratio visualization.
- Booking success and transaction rollback monitoring.
- Automated alerting for system failures and performance degradation.

## Author

**Saajid Ahamed**

GitHub: [SaajidAhamed007](https://github.com/SaajidAhamed007)
