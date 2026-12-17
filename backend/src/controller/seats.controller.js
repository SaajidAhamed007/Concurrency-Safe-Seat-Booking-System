import pool from '../utils/db.js';
import { createReservation } from '../services/reservation.service.js';
import { getLockedSeatIds, getSeatCache, setSeatCache } from '../services/lock.service.js';

export const getSeats = async (req, res) => {
  const { eventId } = req.params;

  try {
    let seats = await getSeatCache(eventId);

    if (!seats) {
      const result = await pool.query(
        `SELECT s.id, s.seat_number, s.status, s.tier_id, st.tier_name, st.price
         FROM seats s
         JOIN seat_tiers st ON st.id = s.tier_id
         WHERE s.event_id = $1
         ORDER BY s.seat_number`,
        [eventId]
      );
      seats = result.rows;
      await setSeatCache(eventId, seats, 120);
    }

    const lockedSeatIds = await getLockedSeatIds(
      eventId,
      seats.map((s) => s.id)
    );

    const response = seats.map((seat) => {
      let status = seat.status;
      if (status === 'available' && lockedSeatIds.has(String(seat.id))) {
        status = 'reserved';
      }

      return {
        id: seat.id,
        seat_number: seat.seat_number,
        tier_id: seat.tier_id,
        tier_name: seat.tier_name,
        price: Number(seat.price),
        status,
      };
    });

    res.json(response);
  } catch (err) {
    console.error('Error fetching seats:', err);
    res.status(500).json({ error: 'Failed to fetch seats' });
  }
};

export const lockSeats = async (req, res) => {
  try {
    const eventId = Number(req.body.event_id);
    const seatIds = req.body.seat_ids;
    const userId = req.user.id;

    if (!eventId || !Array.isArray(seatIds) || seatIds.length === 0) {
      return res.status(400).json({ error: 'event_id and seat_ids are required' });
    }

    const reservation = await createReservation({
      eventId,
      seatIds,
      userId,
    });

    res.status(201).json({
      message: 'Seats reserved successfully',
      data: reservation,
    });
  } catch (err) {
    console.error('Lock seats error:', err.message);
    const status = err.status || 500;
    res.status(status).json({ error: err.message });
  }
};
