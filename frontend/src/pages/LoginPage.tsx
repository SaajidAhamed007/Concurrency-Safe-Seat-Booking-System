import React, { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { api, setStoredUser, setTokens } from '../api/client';

const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || '/events';

  const [email, setEmail] = useState('attendee1@example.com');
  const [password, setPassword] = useState('Password1!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login({ email, password });
      setTokens(res.data.tokens.accessToken, res.data.tokens.refreshToken);
      setStoredUser(res.data.user);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-b from-slate-100 to-white px-4">
      <form onSubmit={onSubmit} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Sign in</h1>
        <p className="text-slate-500 text-sm mb-6">Use a seeded attendee account to book seats.</p>

        {error && <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2">{error}</div>}

        <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
        <input
          className="w-full mb-4 border border-slate-300 rounded-lg px-3 py-2"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
        <input
          className="w-full mb-6 border border-slate-300 rounded-lg px-3 py-2"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-slate-900 text-white font-semibold py-2.5 rounded-lg hover:bg-slate-800 disabled:opacity-60"
        >
          {loading ? 'Signing in…' : 'Sign in'}
        </button>

        <p className="mt-4 text-sm text-slate-500 text-center">
          No account? <Link className="text-slate-900 underline" to="/signup">Create one</Link>
        </p>
      </form>
    </main>
  );
};

export default LoginPage;
