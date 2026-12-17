const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export type AuthUser = {
  id: number;
  email: string;
  name: string;
  role: string;
};

function getAccessToken(): string | null {
  return localStorage.getItem('accessToken');
}

export function setTokens(accessToken: string, refreshToken?: string) {
  localStorage.setItem('accessToken', accessToken);
  if (refreshToken) {
    localStorage.setItem('refreshToken', refreshToken);
  }
}

export function clearTokens() {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem('user');
  return raw ? JSON.parse(raw) : null;
}

export function setStoredUser(user: AuthUser) {
  localStorage.setItem('user', JSON.stringify(user));
}

async function request<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  const token = getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const { idempotencyKey: _k, ...fetchOptions } = options;

  const res = await fetch(`${API_URL}${path}`, {
    ...fetchOptions,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }

  return data as T;
}

export const api = {
  signup: (body: { email: string; password: string; name: string; role?: string }) =>
    request<{ data: { user: AuthUser; tokens: { accessToken: string; refreshToken: string } } }>(
      '/auth/signup',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  login: (body: { email: string; password: string }) =>
    request<{ data: { user: AuthUser; tokens: { accessToken: string; refreshToken: string } } }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  logout: () => request('/auth/logout', { method: 'POST' }),

  me: () => request<{ data: { user: AuthUser } }>('/auth/me'),

  getEvents: () =>
    request<{
      data: Array<{
        id: number;
        title: string;
        description: string;
        venue: string;
        date_time: string;
        banner_url: string;
        starting_price: number;
      }>;
    }>('/events'),

  getEvent: (id: string | number) =>
    request<{
      data: {
        id: number;
        title: string;
        description: string;
        venue: string;
        date_time: string;
        banner_url: string;
        tiers: Array<{ id: number; tier_name: string; price: number }>;
      };
    }>(`/events/${id}`),

  getSeats: (eventId: string | number) =>
    request<
      Array<{
        id: number;
        seat_number: string;
        status: string;
        price: number;
        tier_name: string;
      }>
    >(`/seats/${eventId}`),

  lockSeats: (eventId: number, seatIds: number[], idempotencyKey: string) =>
    request<{
      data: {
        reservationId: number;
        reservationToken: string;
        expiresAt: string;
        seatIds: number[];
        totalAmount: number;
      };
    }>('/seats/lock', {
      method: 'POST',
      body: JSON.stringify({ event_id: eventId, seat_ids: seatIds }),
      idempotencyKey,
    }),

  initiatePayment: (reservationId: number, idempotencyKey: string) =>
    request<{
      data: {
        payment_id: string;
        amount: number;
        status: string;
      };
    }>('/payments', {
      method: 'POST',
      body: JSON.stringify({ reservation_id: reservationId }),
      idempotencyKey,
    }),

  completePayment: (paymentId: string) =>
    request<{
      data: {
        booking?: { id: number };
        payment: { payment_id: string; status: string };
        refundRequired?: boolean;
        reason?: string;
      };
    }>('/payments/complete', {
      method: 'POST',
      body: JSON.stringify({ payment_id: paymentId }),
    }),

  getBooking: (id: number) =>
    request<{ data: Record<string, unknown> }>(`/bookings/${id}`),
};

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
