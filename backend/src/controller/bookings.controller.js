import { confirmReservationBooking, getBookingById, cancelBooking } from '../services/booking.service.js';
import { getActiveReservationForUser } from '../services/reservation.service.js';
import { selectOne } from '../utils/db.js';

/**
 * Confirm reservation after successful payment.
 * Body: { reservation_id, payment_id }
 * Header: Idempotency-Key
 */
export const confirmBooking = async (req, res) => {
  try {
    const reservationId = Number(req.body.reservation_id);
    const paymentId = req.body.payment_id;
    const userId = req.user.id;

    if (!reservationId || !paymentId) {
      return res.status(400).json({ error: 'reservation_id and payment_id are required' });
    }

    const payment = await selectOne(
      `SELECT * FROM transactions
       WHERE payment_id = $1 AND user_id = $2 AND reservation_id = $3`,
      [paymentId, userId, reservationId]
    );

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found for this reservation' });
    }

    if (payment.status !== 'successful') {
      return res.status(409).json({
        error: `Payment status must be successful (current: ${payment.status})`,
      });
    }

    const reservation = await getActiveReservationForUser(reservationId, userId);
    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    const { booking, alreadyConfirmed, seats } = await confirmReservationBooking({
      reservationId,
      userId,
      paymentId,
      transactionId: payment.id,
    });

    res.status(alreadyConfirmed ? 200 : 201).json({
      message: alreadyConfirmed ? 'Booking already confirmed' : 'Booking confirmed',
      data: {
        bookingId: booking.id,
        status: booking.status,
        totalAmount: Number(booking.total_amount),
        paymentId: booking.payment_id,
        seats: seats || undefined,
      },
    });
  } catch (err) {
    console.error('Booking confirm error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const getBooking = async (req, res) => {
  try {
    const booking = await getBookingById(Number(req.params.id), req.user.id);
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    res.json({ data: booking });
  } catch (err) {
    console.error('Get booking error:', err.message);
    res.status(500).json({ error: err.message });
  }
};

export const cancelBookingHandler = async (req, res) => {
  try {
    const result = await cancelBooking(Number(req.params.id), req.user.id);
    res.json({ message: 'Booking cancelled', data: result });
  } catch (err) {
    console.error('Cancel booking error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
};
