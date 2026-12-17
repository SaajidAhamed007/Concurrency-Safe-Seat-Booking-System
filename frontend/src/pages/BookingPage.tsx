import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, getStoredUser, newIdempotencyKey } from '../api/client';

type Seat = {
  id: number;
  seat_number: string;
  status: string;
  price: number;
  tier_name: string;
};

const BookingPage: React.FC = () => {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const user = getStoredUser();

  const [eventTitle, setEventTitle] = useState('Loading…');
  const [venue, setVenue] = useState('');
  const [dateTime, setDateTime] = useState('');
  const [seats, setSeats] = useState<Seat[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!eventId) return;

    Promise.all([api.getEvent(eventId), api.getSeats(eventId)])
      .then(([eventRes, seatsRes]) => {
        setEventTitle(eventRes.data.title);
        setVenue(eventRes.data.venue);
        setDateTime(eventRes.data.date_time);
        setSeats(seatsRes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [eventId]);

  const total = useMemo(
    () => seats.filter((s) => selected.includes(s.id)).reduce((sum, s) => sum + s.price, 0),
    [seats, selected]
  );

  const toggleSeat = (seat: Seat) => {
    if (seat.status !== 'available') return;
    setSelected((prev) =>
      prev.includes(seat.id) ? prev.filter((id) => id !== seat.id) : [...prev, seat.id]
    );
  };

  const reserve = async () => {
    if (!user) {
      navigate('/login', { state: { from: `/book/${eventId}` } });
      return;
    }
    if (!eventId || selected.length === 0) return;

    setSubmitting(true);
    setError(null);
    try {
      const lockRes = await api.lockSeats(Number(eventId), selected, newIdempotencyKey());
      navigate(`/pay/${eventId}`, {
        state: {
          reservationId: lockRes.data.reservationId,
          expiresAt: lockRes.data.expiresAt,
          seatIds: lockRes.data.seatIds,
          totalAmount: lockRes.data.totalAmount,
          eventTitle,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reservation failed');
      // Refresh seat map after conflict
      if (eventId) {
        const seatsRes = await api.getSeats(eventId).catch(() => null);
        if (seatsRes) setSeats(seatsRes);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="w-full max-w-3xl mx-auto bg-white rounded-2xl shadow-lg p-8">
        <Link to="/events" className="text-sm text-slate-500 hover:text-slate-800">← Events</Link>
        <h2 className="text-2xl font-bold text-slate-900 mt-2 mb-1">{eventTitle}</h2>
        <p className="text-sm text-slate-500 mb-6">
          {dateTime ? new Date(dateTime).toLocaleString() : ''} {venue ? `· ${venue}` : ''}
        </p>

        {loading && <p className="text-slate-500">Loading seats…</p>}
        {error && <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2">{error}</div>}

        {!loading && (
          <>
            <div className="mb-2 text-slate-700 font-medium">Select seats</div>
            <div className="flex flex-wrap gap-2 mb-4">
              {seats.map((seat) => {
                const isSelected = selected.includes(seat.id);
                const unavailable = seat.status !== 'available';
                return (
                  <button
                    key={seat.id}
                    type="button"
                    disabled={unavailable}
                    onClick={() => toggleSeat(seat)}
                    title={`${seat.seat_number} · ${seat.tier_name} · $${seat.price}`}
                    className={`min-w-14 h-10 px-2 rounded border text-xs font-semibold
                      ${unavailable ? 'bg-slate-200 text-slate-400 cursor-not-allowed border-slate-200' :
                        isSelected ? 'bg-slate-900 text-white border-slate-900' :
                        'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                  >
                    {seat.seat_number}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 mb-6">Gray = reserved/booked · Dark = selected</p>

            <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-4">
              <div>
                <div className="text-sm text-slate-500">{selected.length} seat(s)</div>
                <div className="text-xl font-bold text-slate-900">${total.toFixed(2)}</div>
              </div>
              <button
                type="button"
                disabled={selected.length === 0 || submitting}
                onClick={reserve}
                className="bg-slate-900 hover:bg-slate-800 text-white font-semibold px-5 py-2.5 rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Reserving…' : user ? 'Reserve seats' : 'Sign in to reserve'}
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
};

export default BookingPage;
