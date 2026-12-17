import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../api/client';

const ConfirmationPage: React.FC = () => {
  const { bookingId } = useParams<{ bookingId: string }>();
  const location = useLocation();
  const navState = location.state as {
    bookingId?: number;
    eventTitle?: string;
    seatIds?: number[];
    totalAmount?: number;
    paymentId?: string;
  } | null;

  const [booking, setBooking] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = Number(bookingId);
    if (!Number.isFinite(id)) return;
    api
      .getBooking(id)
      .then((res) => setBooking(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load booking'));
  }, [bookingId]);

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-sm border border-slate-200 p-8 text-center">
        <div className="text-emerald-600 font-bold text-sm uppercase tracking-wide mb-2">Confirmed</div>
        <h1 className="text-3xl font-black text-slate-900 mb-2">Booking complete</h1>
        <p className="text-slate-500 mb-6">
          {navState?.eventTitle || (booking?.event_id ? `Event #${booking.event_id}` : 'Your seats are allocated.')}
        </p>

        {error && <p className="text-red-600 text-sm mb-4">{error}</p>}

        <div className="text-left bg-slate-50 rounded-lg p-4 text-sm space-y-2 mb-6">
          <div className="flex justify-between"><span className="text-slate-500">Booking ID</span><span>{bookingId}</span></div>
          {navState?.paymentId && (
            <div className="flex justify-between"><span className="text-slate-500">Payment</span><span className="font-mono text-xs">{navState.paymentId}</span></div>
          )}
          {navState?.seatIds && (
            <div className="flex justify-between"><span className="text-slate-500">Seats</span><span>{navState.seatIds.join(', ')}</span></div>
          )}
          {(navState?.totalAmount != null || booking?.total_amount != null) && (
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>${Number(navState?.totalAmount ?? booking?.total_amount).toFixed(2)}</span>
            </div>
          )}
          {booking?.status != null && (
            <div className="flex justify-between"><span className="text-slate-500">Status</span><span>{String(booking.status)}</span></div>
          )}
        </div>

        <Link to="/events" className="inline-block bg-slate-900 text-white px-5 py-2.5 rounded-lg font-semibold hover:bg-slate-800">
          Browse more events
        </Link>
      </div>
    </main>
  );
};

export default ConfirmationPage;
