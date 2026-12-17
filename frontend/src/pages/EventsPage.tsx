import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';

type EventItem = {
  id: number;
  title: string;
  description: string;
  venue: string;
  date_time: string;
  banner_url: string;
  starting_price: number;
};

const EventsPage: React.FC = () => {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEvents()
      .then((res) => setEvents(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load events'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-50 to-white py-12">
      <div className="max-w-6xl mx-auto px-4">
        <div className="mb-8 flex items-center justify-between gap-4">
          <div>
            <Link to="/" className="text-sm text-slate-500 hover:text-slate-800">← Home</Link>
            <h2 className="text-3xl font-extrabold text-slate-900 mt-2">Upcoming Events</h2>
          </div>
          <Link to="/login" className="text-sm font-medium text-slate-700 underline">Account</Link>
        </div>

        {loading && <p className="text-slate-500">Loading events…</p>}
        {error && <p className="text-red-600">{error}</p>}

        {!loading && !error && (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
            {events.map((e) => (
              <article key={e.id} className="bg-white rounded-2xl shadow-md overflow-hidden flex flex-col">
                {e.banner_url && (
                  <img src={e.banner_url} alt={e.title} className="h-40 w-full object-cover" />
                )}
                <div className="p-5 flex flex-col flex-1">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">{e.title}</h3>
                  <div className="text-xs text-slate-500 mb-2">
                    {new Date(e.date_time).toLocaleString()} · {e.venue}
                  </div>
                  <p className="text-sm text-slate-600 line-clamp-2 mb-4">{e.description}</p>
                  <div className="flex items-center justify-between mt-auto pt-2">
                    <span className="text-slate-900 font-semibold">
                      from ${Number(e.starting_price).toFixed(0)}
                    </span>
                    <Link
                      to={`/book/${e.id}`}
                      className="text-sm px-4 py-1.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800"
                    >
                      Book
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  );
};

export default EventsPage;
