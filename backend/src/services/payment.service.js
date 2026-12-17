import crypto from 'crypto';
import pool from '../utils/db.js';
import { confirmReservationBooking } from './booking.service.js';
import { expireReservation, getActiveReservationForUser } from './reservation.service.js';

const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET || 'dev_webhook_secret';

export const createPaymentIntent = async ({ reservationId, userId, idempotencyKey }) => {
  if (idempotencyKey) {
    const existing = await pool.query(
      `SELECT * FROM transactions WHERE idempotency_key = $1 AND user_id = $2 LIMIT 1`,
      [idempotencyKey, userId]
    );
    if (existing.rows.length) {
      return formatPayment(existing.rows[0]);
    }
  }

  const reservation = await getActiveReservationForUser(reservationId, userId);
  if (!reservation) {
    const err = new Error('Reservation not found');
    err.status = 404;
    throw err;
  }

  if (reservation.status !== 'active') {
    const err = new Error(`Reservation is ${reservation.status}`);
    err.status = 409;
    throw err;
  }

  if (new Date(reservation.expires_at) < new Date()) {
    await expireReservation(reservation.id);
    const err = new Error('Reservation has expired');
    err.status = 409;
    throw err;
  }

  const seats = Array.isArray(reservation.seats) ? reservation.seats : JSON.parse(reservation.seats || '[]');
  const amount = seats.reduce((sum, s) => sum + Number(s.price), 0);
  const paymentId = `pay_${crypto.randomBytes(12).toString('hex')}`;

  const result = await pool.query(
    `INSERT INTO transactions
      (reservation_id, user_id, payment_id, amount, status, transaction_type, idempotency_key)
     VALUES ($1, $2, $3, $4, 'pending', 'payment', $5)
     RETURNING *`,
    [reservationId, userId, paymentId, amount, idempotencyKey || null]
  );

  const tx = result.rows[0];

  // Local mock gateway: auto-mark processing and provide a signed webhook payload hint
  await pool.query(
    `UPDATE transactions SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [tx.id]
  );

  return {
    ...formatPayment({ ...tx, status: 'processing' }),
    webhookHint: {
      url: '/payments/webhook',
      event: 'payment.successful',
      payment_id: paymentId,
      reservation_id: reservationId,
    },
  };
};

/**
 * Simulate successful payment for local/dev (no external gateway).
 */
export const simulatePaymentSuccess = async ({ paymentId, userId }) => {
  const eventId = `evt_${crypto.randomBytes(10).toString('hex')}`;
  const payload = {
    event_id: eventId,
    event: 'payment.successful',
    payment_id: paymentId,
  };

  const signature = signPayload(payload);
  return processWebhook(payload, signature, userId);
};

export const signPayload = (payload) => {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
};

export const verifyWebhookSignature = (rawBody, signature) => {
  if (!signature) {
    return false;
  }
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
};

export const processWebhook = async (payload, signature, actingUserId = null) => {
  const rawBody = JSON.stringify(payload);

  if (!verifyWebhookSignature(rawBody, signature)) {
    const err = new Error('Invalid webhook signature');
    err.status = 401;
    throw err;
  }

  const { event_id: webhookEventId, event, payment_id: paymentId } = payload;

  if (!webhookEventId || !paymentId) {
    const err = new Error('Invalid webhook payload');
    err.status = 400;
    throw err;
  }

  // Duplicate webhook detection
  const duplicate = await pool.query(
    `SELECT * FROM transactions WHERE webhook_event_id = $1 LIMIT 1`,
    [webhookEventId]
  );
  if (duplicate.rows.length) {
    return { duplicate: true, payment: formatPayment(duplicate.rows[0]) };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const locked = await client.query(
      `SELECT * FROM transactions WHERE payment_id = $1 FOR UPDATE`,
      [paymentId]
    );

    if (!locked.rows.length) {
      const err = new Error('Payment not found');
      err.status = 404;
      throw err;
    }

    const tx = locked.rows[0];

    if (actingUserId && tx.user_id !== actingUserId) {
      // Webhooks typically don't have user context; allow when actingUserId is null
    }

    if (tx.webhook_event_id && tx.webhook_event_id === webhookEventId) {
      await client.query('COMMIT');
      return { duplicate: true, payment: formatPayment(tx) };
    }

    if (event === 'payment.successful') {
      await client.query(
        `UPDATE transactions
         SET status = 'successful', webhook_event_id = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [webhookEventId, tx.id]
      );
      await client.query('COMMIT');

      try {
        const { booking } = await confirmReservationBooking({
          reservationId: tx.reservation_id,
          userId: tx.user_id,
          paymentId: tx.payment_id,
          transactionId: tx.id,
        });

        return {
          duplicate: false,
          payment: formatPayment({ ...tx, status: 'successful', webhook_event_id: webhookEventId }),
          booking,
        };
      } catch (confirmErr) {
        // Late success after expiry → mark refund pending
        if (confirmErr.status === 409) {
          await pool.query(
            `UPDATE transactions
             SET status = 'refund_pending', error_message = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [confirmErr.message, tx.id]
          );
          return {
            duplicate: false,
            payment: { id: tx.id, payment_id: tx.payment_id, status: 'refund_pending' },
            refundRequired: true,
            reason: confirmErr.message,
          };
        }
        throw confirmErr;
      }
    }

    if (event === 'payment.failed') {
      await client.query(
        `UPDATE transactions
         SET status = 'failed', webhook_event_id = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [webhookEventId, tx.id]
      );
      await client.query('COMMIT');

      if (tx.reservation_id) {
        await expireReservation(tx.reservation_id).catch(() => {});
      }

      return {
        duplicate: false,
        payment: formatPayment({ ...tx, status: 'failed', webhook_event_id: webhookEventId }),
      };
    }

    await client.query('COMMIT');
    const err = new Error(`Unsupported webhook event: ${event}`);
    err.status = 400;
    throw err;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

export const getPaymentById = async (paymentId, userId) => {
  const result = await pool.query(
    `SELECT * FROM transactions WHERE (id::text = $1 OR payment_id = $1) AND user_id = $2 LIMIT 1`,
    [String(paymentId), userId]
  );
  return result.rows[0] ? formatPayment(result.rows[0]) : null;
};

const formatPayment = (tx) => ({
  id: tx.id,
  payment_id: tx.payment_id,
  reservation_id: tx.reservation_id,
  booking_id: tx.booking_id,
  amount: Number(tx.amount),
  status: tx.status,
  transaction_type: tx.transaction_type,
  created_at: tx.created_at,
});

export default {
  createPaymentIntent,
  simulatePaymentSuccess,
  signPayload,
  verifyWebhookSignature,
  processWebhook,
  getPaymentById,
};
