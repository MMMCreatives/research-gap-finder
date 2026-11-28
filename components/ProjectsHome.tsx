'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, errorText, SOURCE_GROUPS, type ProjectSummary } from './api';

type Status = { database: boolean; ai: boolean; auth: boolean };

export function ProjectsHome() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ projects: ProjectSummary[] }>('/api/projects')
      .then((d) => setProjects(d.projects))
      .catch((e) => setError(errorText(e)));
    fetch('/api/status')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => null);
  }, []);

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="mb-4 flex items-end justify-between">
          <h2 className="text-lg font-semibold">Your projects</h2>
          {status && (
            <p className="text-xs text-muted">
              Database {status.database ? 'connected' : 'unreachable'} · AI {status.ai ? 'on' : 'off (rule-based mode)'}
            </p>
          )}
        </div>
        {error && <p className="card border-bad/30 bg-bad-soft p-4 text-sm text-bad">{error}</p>}
        {!projects && !error && <p className="text-sm text-muted">Loading projects…</p>}
        {projects?.length === 0 && (
          <div className="card p-8 text-center text-sm text-muted">
            No projects yet. Start one with a topic on the right; the first run takes one to three minutes.
          </div>
        )}
        <ul className="grid gap-3">
          {projects?.map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`} className="card block p-4 transition-colors hover:border-brand/40">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.title}</p>
                    <p className="mt-0.5 truncate text-sm text-muted">{p.topic}</p>
                  </div>
                  <span className="chip shrink-0 bg-brand-soft text-brand">{p.mode === 'validate' ? 'Validate a gap' : 'Discover gaps'}</span>
                </div>
                <p className="mt-3 text-xs text-muted">
                  {p.papers ?? 0} papers · {p.included ?? 0} included · {p.gaps ?? 0} gaps · updated {new Date(p.updated_at).toLocaleDateString()}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <NewProject />
    </div>
  );
}

function NewProject() {
  const router = useRouter();
  const [mode, setMode] = useState<'discover' | 'validate'>('discover');
  const [topic, setTopic] = useState('');
  const [statement, setStatement] = useState('');
  const [groups, setGroups] = useState<string[]>(['papers']);
  const [fromYear, setFromYear] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { project } = await api<{ project: { id: string } }>('/api/projects', {
        method: 'POST',
        json: {
          topic,
          mode,
          statement: mode === 'validate' ? statement : null,
          groups,
          from_year: fromYear ? Number(fromYear) : null,
        },
      });
      await api(`/api/projects/${project.id}/runs`, { method: 'POST' });
      router.push(`/projects/${project.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  const toggle = (id: string) => setGroups((g) => (g.includes(id) ? (g.length > 1 ? g.filter((x) => x !== id) : g) : [...g, id]));

  return (
    <form onSubmit={submit} className="card h-fit p-5">
      <h2 className="text-lg font-semibold">New project</h2>
      <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-bg p-1 text-sm">
        {(['discover', 'validate'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded-md px-3 py-1.5 ${mode === m ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}
          >
            {m === 'discover' ? 'Discover gaps' : 'Validate my gap'}
          </button>
        ))}
      </div>
      <label className="label mt-4" htmlFor="topic">
        Research topic
      </label>
      <input
        id="topic"
        className="input"
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="e.g. remote work and employee sleep quality"
        required
        minLength={3}
        maxLength={300}
      />
      {mode === 'validate' && (
        <>
          <label className="label mt-4" htmlFor="statement">
            The gap you want to check
          </label>
          <textarea
            id="statement"
            className="input min-h-24"
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            placeholder="e.g. Few studies examine sleep outcomes of remote work among shift workers in low-income countries."
            required
            minLength={10}
            maxLength={1000}
          />
        </>
      )}
      <fieldset className="mt-4">
        <legend className="label">Sources</legend>
        <div className="grid gap-2">
          {SOURCE_GROUPS.map((g) => (
            <label key={g.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={groups.includes(g.id)} onChange={() => toggle(g.id)} />
              <span>
                {g.label} <span className="text-muted">({g.detail})</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="label mt-4" htmlFor="from">
        Published from (optional)
      </label>
      <input id="from" className="input" type="number" min={1900} max={2100} value={fromYear} onChange={(e) => setFromYear(e.target.value)} placeholder="2015" />
      {error && <p className="mt-3 text-sm text-bad">{error}</p>}
      <button className="btn-primary mt-5 w-full" disabled={busy}>
        {busy ? 'Starting…' : 'Create and run'}
      </button>
      <p className="mt-3 text-xs text-muted">Searches abstracts from free scholarly APIs. Nothing is sent anywhere else unless you configure a model.</p>
    </form>
  );
}
