'use client';

import { useState } from 'react';
import { api, errorText } from '@/components/api';

export default function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/session', { method: 'POST', json: { password } });
      const next = new URLSearchParams(window.location.search).get('next');
      window.location.href = next?.startsWith('/') && !next.startsWith('//') ? next : '/';
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mx-auto mt-10 max-w-sm p-6">
      <h1 className="text-lg font-semibold">Sign in</h1>
      <p className="mt-1 text-sm text-muted">This instance is protected with a password set by its owner.</p>
      <label className="label mt-4" htmlFor="password">
        Password
      </label>
      <input id="password" type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
      {error && <p className="mt-3 text-sm text-bad">{error}</p>}
      <button className="btn-primary mt-4 w-full" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
