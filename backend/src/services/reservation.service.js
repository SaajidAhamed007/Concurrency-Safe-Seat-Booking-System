import pool from '../utils/db.js';
import {
  acquireSeatLocks,
  createReservationToken,
  releaseReservationLocks,
  invalidateSeatCache,
  LOCK_TTL_SECONDS,
} from './lock.service.js';

/**
 * Reserve seats: Redis locks + durable PostgreSQL reservation (all-or-nothing).
 */
export const createReservation = async ({ eventId, seatIds, userId }) => {
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    const err = new Error('seat_ids must be a non-empty array');
    err.status = 400;
    throw err;
  }

  const uniqueSeatIds = [...new Set(seatIds.map(Number))].sort((a, b) => a - b);
  const reservationToken = createReservationToken();

  // Acquire Redis locks first
  await acquireSeatLocks(eventId, uniqueSeatIds, reservationToken);

  const client = await pool.connect();
  const expiresAt = new Date(Date.now() + LOCK_TTL_SECONDS * 1000);

  try {
    await client.query('BEGIN');

    // Validate seats exist, are available, and belong to event (ordered FOR UPDATE)
    const seatsResult = await client.query(
      `SELECT s.id, s.status, st.price
       FROM seats s
       JOIN seat_tiers st ON st.id = s.tier_id
       WHERE s.event_id = $1
         AND s.id = ANY($2::int[])
       ORDER BY s.id
       FOR UPDATE OF s`,
      [eventId, uniqueSeatIds]
    );

    if (seatsResult.rows.length !== uniqueSeatIds.length) {
      const err = new Error('One or more seats were not found for this event');
      err.status = 404;
      throw err;
    }

    for (const seat of seatsResult.rows) {
      if (seat.status !== 'available') {
        const err = new Error(`Seat ${seat.id} is not available`);
        err.status = 409;
        throw err;
      }
    }

    const reservationResult = await client.query(
      `INSERT INTO reservations (event_id, user_id, reservation_token, status, expires_at)
       VALUES ($1, $2, $3, 'active', $4)
       RETURNING id, reservation_token, expires_at, status`,
      [eventId, userId, reservationToken, expiresAt]
    );

    const reservation = reservationResult.rows[0];
    let totalAmount = 0;

    for (const seat of seatsResult.rows) {
      totalAmount += Number(seat.price);
      await client.query(
        `INSERT INTO reservation_seats (reservation_id, seat_id, price)
         VALUES ($1, $2, $3)`,
        [reservation.id, seat.id, seat.price]
      );

      await client.query(
        `UPDATE seats SET status = 'reserved', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [seat.id]
      );
    }

    await client.query('COMMIT');
    await invalidateSeatCache(eventId);

    return {
      reservationId: reservation.id,
      reservationToken: reservation.reservation_token,
      expiresAt: reservation.expires_at,
      seatIds: uniqueSeatIds,
      totalAmount,
      status: reservation.status,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    await releaseReservationLocks(reservationToken).catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/**
 * Expire a reservation and release seats/locks if still active.
 */
export const expireReservation = async (reservationId, client = null) => {
  const ownsClient = !client;
  const db = client || (await pool.connect());

  try {
    if (ownsClient) {
      await db.query('BEGIN');
    }

    const reservation = await db.query(
      `SELECT id, event_id, reservation_token, status
       FROM reservations
       WHERE id = $1
       FOR UPDATE`,
      [reservationId]
    );

    if (!reservation.rows.length) {
      return null;
    }

    const row = reservation.rows[0];
    if (row.status !== 'active') {
      return row;
    }

    const seats = await db.query(
      `SELECT seat_id FROM reservation_seats WHERE reservation_id = $1`,
      [reservationId]
    );

    await db.query(
      `UPDATE reservations SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [reservationId]
    );

    for (const { seat_id } of seats.rows) {
      await db.query(
        `UPDATE seats SET status = 'available', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'reserved'`,
        [seat_id]
      );
    }

    if (ownsClient) {
      await db.query('COMMIT');
    }

    await releaseReservationLocks(row.reservation_token).catch(() => {});
    await invalidateSeatCache(row.event_id).catch(() => {});

    return { ...row, status: 'expired' };
  } catch (err) {
    if (ownsClient) {
      await db.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    if (ownsClient) {
      db.release();
    }
  }
};

export const getActiveReservationForUser = async (reservationId, userId) => {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT r.*,
              COALESCE(json_agg(json_build_object('seat_id', rs.seat_id, 'price', rs.price) ORDER BY rs.seat_id)
                FILTER (WHERE rs.id IS NOT NULL), '[]') AS seats
       FROM reservations r
       LEFT JOIN reservation_seats rs ON rs.reservation_id = r.id
       WHERE r.id = $1 AND r.user_id = $2
       GROUP BY r.id`,
      [reservationId, userId]
    );

    return result.rows[0] || null;
  } finally {
    client.release();
  }
};

export default {
  createReservation,
  expireReservation,
  getActiveReservationForUser,
};
