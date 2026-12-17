import React from 'react';
import { Link } from 'react-router-dom';
import { clearTokens, getStoredUser } from '../api/client';

const HomePage: React.FC = () => {
  const user = getStoredUser();

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#e2e8f0_0%,_#f8fafc_55%,_#ffffff_100%)]">
      <header className="flex items-center justify-between px-6 py-5 max-w-6xl mx-auto">
        <span className="text-lg font-black tracking-tight text-slate-900">SeatSafe</span>
        <nav className="flex items-center gap-4 text-sm">
          <Link to="/events" className="text-slate-600 hover:text-slate-900">Events</Link>
          {user ? (
            <>
              <span className="text-slate-500">{user.name}</span>
              <button
                type="button"
                className="text-slate-900 underline"
                onClick={() => {
                  clearTokens();
                  window.location.href = '/';
                }}
              >
                Log out
              </button>
            </>
          ) : (
            <Link to="/login" className="text-slate-900 font-medium">Sign in</Link>
          )}
        </nav>
      </header>

      <section className="max-w-6xl mx-auto px-6 pt-16 pb-24 grid lg:grid-cols-2 gap-12 items-center">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-500 mb-4">SeatSafe</p>
          <h1 className="text-4xl sm:text-5xl font-black text-slate-900 leading-tight mb-4">
            Book seats without double bookings
          </h1>
          <p className="text-lg text-slate-600 mb-8 max-w-xl">
            Distributed locks, transactional confirmation, and idempotent checkout for high-concurrency events.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/events"
              className="inline-block bg-slate-900 hover:bg-slate-800 text-white px-6 py-3 rounded-lg text-base font-semibold"
            >
              Browse events
            </Link>
            {!user && (
              <Link
                to="/signup"
                className="inline-block border border-slate-300 text-slate-800 px-6 py-3 rounded-lg text-base font-semibold hover:bg-white"
              >
                Create account
              </Link>
            )}
          </div>
        </div>
        <div className="relative min-h-[280px] rounded-2xl overflow-hidden shadow-lg">
          <img
            src="https://images.unsplash.com/photo-1464983953574-0892a716854b?auto=format&fit=crop&w=1200&q=80"
            alt="Concert crowd"
            className="absolute inset-0 w-full h-full object-cover"
          />
        </div>
      </section>
    </main>
  );
};

export default HomePage;
