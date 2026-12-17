import crypto from 'crypto';
import { selectOne, query } from '../utils/db.js';

/**
 * Persist idempotency keys for mutation endpoints.
 * Requires authMiddleware (req.user) and Idempotency-Key header.
 */
export const idempotencyMiddleware = async (req, res, next) => {
  const idempotencyKey = req.headers['idempotency-key'];

  if (!idempotencyKey) {
    return res.status(400).json({
      error: 'Idempotency-Key header is required',
    });
  }

  if (!req.user?.id) {
    return res.status(401).json({ error: 'Authentication required for idempotent requests' });
  }

  const requestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(req.body || {}))
    .digest('hex');

  const method = req.method.toUpperCase();
  const path = req.baseUrl + (req.route?.path || req.path);

  try {
    const existing = await selectOne(
      `SELECT request_hash, response_status, response_body
       FROM idempotency_keys
       WHERE key = $1 AND user_id = $2 AND method = $3 AND path = $4`,
      [idempotencyKey, req.user.id, method, path]
    );

    if (existing) {
      if (existing.request_hash !== requestHash) {
        return res.status(409).json({
          error: 'Idempotency key reused with a different payload',
        });
      }

      return res.status(existing.response_status).json(existing.response_body);
    }

    req.idempotency = {
      key: idempotencyKey,
      userId: req.user.id,
      method,
      path,
      requestHash,
    };

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode || 200;

      if (req.idempotency && status < 500) {
        query(
          `INSERT INTO idempotency_keys (key, user_id, method, path, request_hash, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (key, user_id, method, path) DO NOTHING`,
          [
            req.idempotency.key,
            req.idempotency.userId,
            req.idempotency.method,
            req.idempotency.path,
            req.idempotency.requestHash,
            status,
            JSON.stringify(body),
          ]
        ).catch((err) => console.error('Failed to persist idempotency key:', err.message));
      }

      return originalJson(body);
    };

    next();
  } catch (err) {
    console.error('Idempotency middleware error:', err.message);
    return res.status(500).json({ error: 'Idempotency check failed' });
  }
};

export default idempotencyMiddleware;
