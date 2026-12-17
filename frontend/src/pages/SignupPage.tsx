import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setStoredUser, setTokens } from '../api/client';

const SignupPage: React.FC = () => {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.signup({ name, email, password, role: 'attendee' });
      setTokens(res.data.tokens.accessToken, res.data.tokens.refreshToken);
      setStoredUser(res.data.user);
      navigate('/events');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-b from-slate-100 to-white px-4">
      <form onSubmit={onSubmit} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900 mb-6">Create account</h1>

        {error && <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2">{error}</div>}

        <label className="block text-sm font-medium text-slate-700 mb-1">Name</label>
        <input className="w-full mb-4 border border-slate-300 rounded-lg px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} required />

        <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
        <input className="w-full mb-4 border border-slate-300 rounded-lg px-3 py-2" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />

        <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
        <input className="w-full mb-2 border border-slate-300 rounded-lg px-3 py-2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <p className="text-xs text-slate-500 mb-6">Min 8 chars with upper, lower, number, and special (!@#$%^&*).</p>

        <button type="submit" disabled={loading} className="w-full bg-slate-900 text-white font-semibold py-2.5 rounded-lg hover:bg-slate-800 disabled:opacity-60">
          {loading ? 'Creating…' : 'Sign up'}
        </button>

        <p className="mt-4 text-sm text-slate-500 text-center">
          Already have an account? <Link className="text-slate-900 underline" to="/login">Sign in</Link>
        </p>
      </form>
    </main>
  );
};

export default SignupPage;
