import crypto from 'crypto';
import redisClient, { isRedisReady } from '../utils/redis.js';

export const LOCK_TTL_SECONDS = Number(process.env.SEAT_LOCK_TTL_SECONDS || 300);

const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const seatLockKey = (eventId, seatId) => `seat:lock:${eventId}:${seatId}`;
const reservationLocksKey = (reservationToken) => `reservation:locks:${reservationToken}`;

export const createReservationToken = () => crypto.randomUUID();

/**
 * Acquire distributed locks for all seats (all-or-nothing).
 * Fails closed if Redis is unavailable.
 */
export const acquireSeatLocks = async (eventId, seatIds, reservationToken) => {
  if (!isRedisReady()) {
    const err = new Error('Redis unavailable — failing closed for lock-dependent reservation');
    err.status = 503;
    throw err;
  }

  const sortedSeatIds = [...seatIds].map(Number).sort((a, b) => a - b);
  const acquired = [];

  try {
    for (const seatId of sortedSeatIds) {
      const key = seatLockKey(eventId, seatId);
      const result = await redisClient.set(key, reservationToken, 'EX', LOCK_TTL_SECONDS, 'NX');

      if (result !== 'OK') {
        const err = new Error(`Seat ${seatId} is already reserved`);
        err.status = 409;
        err.code = 'SEAT_LOCKED';
        throw err;
      }

      acquired.push({ seatId, key });
    }

    if (acquired.length > 0) {
      const setKey = reservationLocksKey(reservationToken);
      await redisClient.sadd(setKey, ...acquired.map((a) => a.key));
      await redisClient.expire(setKey, LOCK_TTL_SECONDS);
    }

    return {
      reservationToken,
      seatIds: sortedSeatIds,
      expiresInSeconds: LOCK_TTL_SECONDS,
    };
  } catch (err) {
    if (acquired.length > 0) {
      await releaseLocksByKeys(acquired.map((a) => a.key), reservationToken);
      await redisClient.del(reservationLocksKey(reservationToken)).catch(() => {});
    }
    throw err;
  }
};

/**
 * Release a single lock only if owned by reservationToken (atomic compare-and-delete).
 */
export const releaseSeatLock = async (eventId, seatId, reservationToken) => {
  if (!isRedisReady()) {
    return 0;
  }
  const key = seatLockKey(eventId, seatId);
  return redisClient.eval(RELEASE_LOCK_LUA, 1, key, reservationToken);
};

/**
 * Release multiple locks by key using ownership check.
 */
export const releaseLocksByKeys = async (keys, reservationToken) => {
  if (!isRedisReady() || !keys.length) {
    return;
  }

  for (const key of keys) {
    await redisClient.eval(RELEASE_LOCK_LUA, 1, key, reservationToken);
  }
};

/**
 * Release all locks tracked for a reservation token.
 */
export const releaseReservationLocks = async (reservationToken) => {
  if (!isRedisReady()) {
    return;
  }

  const setKey = reservationLocksKey(reservationToken);
  const keys = await redisClient.smembers(setKey);

  if (keys.length) {
    await releaseLocksByKeys(keys, reservationToken);
  }

  await redisClient.del(setKey);
};

/**
 * Verify Redis lock ownership for seats.
 */
export const verifyLockOwnership = async (eventId, seatIds, reservationToken) => {
  if (!isRedisReady()) {
    const err = new Error('Redis unavailable');
    err.status = 503;
    throw err;
  }

  for (const seatId of seatIds) {
    const owner = await redisClient.get(seatLockKey(eventId, seatId));
    if (owner !== reservationToken) {
      const err = new Error(`Seat ${seatId} lock ownership mismatch or expired`);
      err.status = 409;
      throw err;
    }
  }
};

/**
 * Get locked seat IDs for an event without using KEYS.
 * Uses seats list + MGET on known lock keys.
 */
export const getLockedSeatIds = async (eventId, seatIds) => {
  if (!isRedisReady() || !seatIds.length) {
    return new Set();
  }

  const keys = seatIds.map((id) => seatLockKey(eventId, id));
  const values = await redisClient.mget(...keys);
  const locked = new Set();

  values.forEach((val, idx) => {
    if (val) {
      locked.add(String(seatIds[idx]));
    }
  });

  return locked;
};

export const invalidateSeatCache = async (eventId) => {
  if (!isRedisReady()) {
    return;
  }
  await redisClient.del(`cache:seats:${eventId}`);
};

export const getSeatCache = async (eventId) => {
  if (!isRedisReady()) {
    return null;
  }
  const cached = await redisClient.get(`cache:seats:${eventId}`);
  return cached ? JSON.parse(cached) : null;
};

export const setSeatCache = async (eventId, seats, ttlSeconds = 120) => {
  if (!isRedisReady()) {
    return;
  }
  await redisClient.set(`cache:seats:${eventId}`, JSON.stringify(seats), 'EX', ttlSeconds);
};

export default {
  createReservationToken,
  acquireSeatLocks,
  releaseSeatLock,
  releaseLocksByKeys,
  releaseReservationLocks,
  verifyLockOwnership,
  getLockedSeatIds,
  invalidateSeatCache,
  getSeatCache,
  setSeatCache,
  LOCK_TTL_SECONDS,
};
