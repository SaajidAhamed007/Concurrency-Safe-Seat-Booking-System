import express from 'express';
import {
  confirmBooking,
  getBooking,
  cancelBookingHandler,
} from '../controller/bookings.controller.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { idempotencyMiddleware } from '../middleware/idempotency.middleware.js';

const router = express.Router();

router.post('/confirm', authMiddleware, idempotencyMiddleware, confirmBooking);
router.get('/:id', authMiddleware, getBooking);
router.post('/:id/cancel', authMiddleware, cancelBookingHandler);

export default router;
