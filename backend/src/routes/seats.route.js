import express from 'express';
import { getSeats, lockSeats } from '../controller/seats.controller.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { idempotencyMiddleware } from '../middleware/idempotency.middleware.js';

const router = express.Router();

router.get('/:eventId', getSeats);
router.post('/lock', authMiddleware, idempotencyMiddleware, lockSeats);

export default router;
