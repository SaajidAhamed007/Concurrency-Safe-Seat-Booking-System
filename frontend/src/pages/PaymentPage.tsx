import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, getStoredUser, newIdempotencyKey } from '../api/client';

interface PayState {
  reservationId: number;
  expiresAt: string;
  seatIds: number[];
  totalAmount: number;
  eventTitle: string;
}

const PaymentPage: React.FC = () => {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as PayState | null;
  const user = getStoredUser();

  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!state || !user) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-slate-900 mb-2">No active reservation</h1>
          <p className="text-slate-500 mb-4">Start by selecting seats for an event.</p>
          <Link to="/events" className="text-slate-900 underline">Browse events</Link>
        </div>
      </main>
    );
  }

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcessing(true);
    setError(null);

    try {
      const paymentRes = await api.initiatePayment(state.reservationId, newIdempotencyKey());
      const completeRes = await api.completePayment(paymentRes.data.payment_id);

      if (completeRes.data.refundRequired) {
        throw new Error(completeRes.data.reason || 'Payment succeeded but reservation expired — refund required');
      }

      const bookingId = completeRes.data.booking?.id;
      navigate(`/booking/${bookingId || 'status'}`, {
        state: {
          bookingId,
          eventTitle: state.eventTitle,
          seatIds: state.seatIds,
          totalAmount: state.totalAmount,
          paymentId: paymentRes.data.payment_id,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed');
      setProcessing(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
        <Link to={`/book/${eventId}`} className="text-sm text-slate-500 hover:text-slate-800">← Back</Link>
        <h1 className="text-2xl font-bold text-slate-900 mt-2 mb-1">Checkout</h1>
        <p className="text-slate-500 text-sm mb-6">{state.eventTitle}</p>

        <div className="bg-slate-50 rounded-lg p-4 mb-6 text-sm space-y-2">
          <div className="flex justify-between"><span className="text-slate-500">Seats</span><span>{state.seatIds.join(', ')}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Expires</span><span>{new Date(state.expiresAt).toLocaleTimeString()}</span></div>
          <div className="flex justify-between font-semibold text-base pt-2 border-t border-slate-200">
            <span>Total</span><span>${Number(state.totalAmount).toFixed(2)}</span>
          </div>
        </div>

        {error && <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2">{error}</div>}

        <form onSubmit={pay}>
          <p className="text-xs text-slate-500 mb-4">
            Local mock payment — no real card required. Completing checkout signs a webhook and confirms the booking transactionally.
          </p>
          <button
            type="submit"
            disabled={processing}
            className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold py-3 rounded-lg disabled:opacity-60"
          >
            {processing ? 'Processing…' : `Pay $${Number(state.totalAmount).toFixed(2)}`}
          </button>
        </form>
      </div>
    </main>
  );
};

export default PaymentPage;
