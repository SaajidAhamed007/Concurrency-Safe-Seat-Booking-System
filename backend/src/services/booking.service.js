import crypto from 'crypto';
import pool from '../utils/db.js';
import { expireReservation } from './reservation.service.js';
import { releaseReservationLocks, invalidateSeatCache, verifyLockOwnership } from './lock.service.js';

const MAX_DEADLOCK_RETRIES = 3;

const isDeadlock = (err) => err?.code === '40P01' || /deadlock/i.test(err?.message || '');

/**
 * Confirm a reservation into a booking after payment success.
 * Uses ordered FOR UPDATE, ownership/expiry checks, and deadlock-safe retries.
 */
export const confirmReservationBooking = async ({
  reservationId,
  userId,
  paymentId,
  transactionId,
}) => {
  let lastError;

  for (let attempt = 1; attempt <= MAX_DEADLOCK_RETRIES; attempt++) {
    try {
      return await confirmOnce({ reservationId, userId, paymentId, transactionId });
    } catch (err) {
      lastError = err;
      if (isDeadlock(err) && attempt < MAX_DEADLOCK_RETRIES) {
        await new Promise((r) => setTimeout(r, 25 * attempt));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
};

const confirmOnce = async ({ reservationId, userId, paymentId, transactionId }) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const reservationResult = await client.query(
      `SELECT *
       FROM reservations
       WHERE id = $1
       FOR UPDATE`,
      [reservationId]
    );

    if (!reservationResult.rows.length) {
      const err = new Error('Reservation not found');
      err.status = 404;
      throw err;
    }

    const reservation = reservationResult.rows[0];

    if (reservation.user_id !== userId) {
      const err = new Error('Reservation does not belong to this user');
      err.status = 403;
      throw err;
    }

    if (reservation.status === 'confirmed') {
      const existing = await client.query(
        `SELECT id, status, total_amount, payment_id
         FROM bookings
         WHERE reservation_id = $1
         LIMIT 1`,
        [reservationId]
      );
      await client.query('COMMIT');
      return { booking: existing.rows[0], alreadyConfirmed: true };
    }

    if (reservation.status !== 'active') {
      const err = new Error(`Reservation is ${reservation.status}`);
      err.status = 409;
      throw err;
    }

    if (new Date(reservation.expires_at) < new Date()) {
      await expireReservation(reservationId, client);
      await client.query('COMMIT');
      const err = new Error('Reservation has expired');
      err.status = 409;
      throw err;
    }

    const seatRows = await client.query(
      `SELECT rs.seat_id, rs.price
       FROM reservation_seats rs
       WHERE rs.reservation_id = $1
       ORDER BY rs.seat_id`,
      [reservationId]
    );

    const seatIds = seatRows.rows.map((r) => r.seat_id);
    const totalAmount = seatRows.rows.reduce((sum, r) => sum + Number(r.price), 0);

    // Verify Redis lock ownership when Redis is available
    try {
      await verifyLockOwnership(reservation.event_id, seatIds, reservation.reservation_token);
    } catch (lockErr) {
      // Durable expiry still protects; lock mismatch means another coordinator may have taken over
      if (lockErr.status === 503) {
        // Redis down — PostgreSQL is authoritative
      } else {
        throw lockErr;
      }
    }

    const lockedSeats = await client.query(
      `SELECT id, status
       FROM seats
       WHERE event_id = $1
         AND id = ANY($2::int[])
       ORDER BY id
       FOR UPDATE`,
      [reservation.event_id, seatIds]
    );

    if (lockedSeats.rows.length !== seatIds.length) {
      const err = new Error('Seat inventory mismatch');
      err.status = 409;
      throw err;
    }

    for (const seat of lockedSeats.rows) {
      if (seat.status === 'booked') {
        const err = new Error(`Seat ${seat.id} is already booked`);
        err.status = 409;
        throw err;
      }
      if (seat.status !== 'reserved') {
        const err = new Error(`Seat ${seat.id} is not reserved`);
        err.status = 409;
        throw err;
      }
    }

    const bookingResult = await client.query(
      `INSERT INTO bookings (event_id, user_id, reservation_id, status, payment_id, total_amount)
       VALUES ($1, $2, $3, 'confirmed', $4, $5)
       RETURNING id, event_id, user_id, status, payment_id, total_amount, created_at`,
      [reservation.event_id, userId, reservationId, paymentId, totalAmount]
    );

    const booking = bookingResult.rows[0];

    for (const row of seatRows.rows) {
      await client.query(
        `UPDATE seats SET status = 'booked', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [row.seat_id]
      );

      await client.query(
        `INSERT INTO booking_seats (booking_id, seat_id, price)
         VALUES ($1, $2, $3)`,
        [booking.id, row.seat_id, row.price]
      );

      const ticketId = `TKT-${booking.id}-${row.seat_id}-${crypto.randomBytes(4).toString('hex')}`;
      await client.query(
        `INSERT INTO tickets (ticket_id, booking_id, seat_id, qr_code_data, status)
         VALUES ($1, $2, $3, $4, 'generated')`,
        [ticketId, booking.id, row.seat_id, JSON.stringify({ ticketId, bookingId: booking.id, seatId: row.seat_id })]
      );
    }

    await client.query(
      `UPDATE reservations SET status = 'confirmed', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [reservationId]
    );

    if (transactionId) {
      await client.query(
        `UPDATE transactions
         SET booking_id = $1, status = 'successful', updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [booking.id, transactionId]
      );
    }

    await client.query('COMMIT');

    await releaseReservationLocks(reservation.reservation_token).catch(() => {});
    await invalidateSeatCache(reservation.event_id).catch(() => {});

    return { booking, alreadyConfirmed: false, seats: seatIds };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

export const getBookingById = async (bookingId, userId) => {
  const result = await pool.query(
    `SELECT b.*,
            COALESCE(json_agg(json_build_object(
              'seat_id', bs.seat_id,
              'seat_number', s.seat_number,
              'price', bs.price
            ) ORDER BY bs.seat_id) FILTER (WHERE bs.id IS NOT NULL), '[]') AS seats,
            COALESCE(json_agg(DISTINCT jsonb_build_object(
              'ticket_id', t.ticket_id,
              'seat_id', t.seat_id,
              'status', t.status
            )) FILTER (WHERE t.id IS NOT NULL), '[]') AS tickets
     FROM bookings b
     LEFT JOIN booking_seats bs ON bs.booking_id = b.id
     LEFT JOIN seats s ON s.id = bs.seat_id
     LEFT JOIN tickets t ON t.booking_id = b.id
     WHERE b.id = $1 AND b.user_id = $2
     GROUP BY b.id`,
    [bookingId, userId]
  );

  return result.rows[0] || null;
};

export const cancelBooking = async (bookingId, userId) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const bookingResult = await client.query(
      `SELECT * FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId]
    );

    if (!bookingResult.rows.length) {
      const err = new Error('Booking not found');
      err.status = 404;
      throw err;
    }

    const booking = bookingResult.rows[0];

    if (booking.user_id !== userId) {
      const err = new Error('Not authorized to cancel this booking');
      err.status = 403;
      throw err;
    }

    if (booking.status !== 'confirmed') {
      const err = new Error(`Booking cannot be cancelled from status ${booking.status}`);
      err.status = 409;
      throw err;
    }

    const seats = await client.query(
      `SELECT seat_id FROM booking_seats WHERE booking_id = $1 ORDER BY seat_id`,
      [bookingId]
    );

    await client.query(
      `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
      [seats.rows.map((s) => s.seat_id)]
    );

    for (const { seat_id } of seats.rows) {
      await client.query(
        `UPDATE seats SET status = 'available', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [seat_id]
      );
    }

    await client.query(
      `DELETE FROM booking_seats WHERE booking_id = $1`,
      [bookingId]
    );

    await client.query(
      `UPDATE tickets SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE booking_id = $1`,
      [bookingId]
    );

    await client.query(
      `UPDATE bookings SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [bookingId]
    );

    await client.query('COMMIT');
    await invalidateSeatCache(booking.event_id).catch(() => {});

    return { id: bookingId, status: 'cancelled' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

export default {
  confirmReservationBooking,
  getBookingById,
  cancelBooking,
};
