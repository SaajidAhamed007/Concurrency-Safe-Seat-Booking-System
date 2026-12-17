import express from 'express';
import {
  initiatePayment,
  completePayment,
  paymentWebhook,
  getPayment,
} from '../controller/payments.controller.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { idempotencyMiddleware } from '../middleware/idempotency.middleware.js';

const router = express.Router();

router.post('/', authMiddleware, idempotencyMiddleware, initiatePayment);
router.post('/complete', authMiddleware, completePayment);
router.post('/webhook', paymentWebhook);
router.get('/:id', authMiddleware, getPayment);

export default router;
