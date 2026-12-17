import {
  createPaymentIntent,
  simulatePaymentSuccess,
  processWebhook,
  getPaymentById,
  signPayload,
} from '../services/payment.service.js';

export const initiatePayment = async (req, res) => {
  try {
    const reservationId = Number(req.body.reservation_id);
    if (!reservationId) {
      return res.status(400).json({ error: 'reservation_id is required' });
    }

    const idempotencyKey = req.headers['idempotency-key'] || null;
    const payment = await createPaymentIntent({
      reservationId,
      userId: req.user.id,
      idempotencyKey,
    });

    res.status(201).json({
      message: 'Payment initiated',
      data: payment,
    });
  } catch (err) {
    console.error('Payment initiate error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
};

/**
 * Dev helper: complete a pending payment and confirm booking via signed webhook flow.
 */
export const completePayment = async (req, res) => {
  try {
    const paymentId = req.body.payment_id;
    if (!paymentId) {
      return res.status(400).json({ error: 'payment_id is required' });
    }

    const result = await simulatePaymentSuccess({
      paymentId,
      userId: req.user.id,
    });

    res.json({
      message: 'Payment completed',
      data: result,
    });
  } catch (err) {
    console.error('Payment complete error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const paymentWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-payment-signature'] || req.headers['x-webhook-signature'];
    const payload = req.body;

    // Allow local unsigned payloads only when explicitly signed by our helper
    let sig = signature;
    if (!sig && process.env.NODE_ENV !== 'production') {
      sig = signPayload(payload);
    }

    const result = await processWebhook(payload, sig);
    res.json({ message: 'Webhook processed', data: result });
  } catch (err) {
    console.error('Webhook error:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const getPayment = async (req, res) => {
  try {
    const payment = await getPaymentById(req.params.id, req.user.id);
    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    res.json({ data: payment });
  } catch (err) {
    console.error('Get payment error:', err.message);
    res.status(500).json({ error: err.message });
  }
};
