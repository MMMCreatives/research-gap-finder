'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, authorLine, errorText, type Paper } from './api';

const FILTERS = ['included', 'pending', 'excluded', 'all'] as const;

export function PapersTab({ projectId, version }: { projectId: string; version: number }) {
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('included');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ papers: Paper[] }>(`/api/projects/${projectId}/papers`)
      .then((d) => setPapers(d.papers))
      .catch((e) => setError(errorText(e)));
  }, [projectId]);
  useEffect(load, [load, version]);

  async function setStatus(paper: Paper, status: Paper['status']) {
    setPapers((list) => list?.map((p) => (p.id === paper.id ? { ...p, status } : p)) ?? null);
    try {
      await api(`/api/papers/${paper.id}`, { method: 'PATCH', json: { status } });
    } catch (e) {
      setError(errorText(e));
      load();
    }
  }

  const shown = papers?.filter((p) => filter === 'all' || p.status === filter) ?? [];
  const count = (f: (typeof FILTERS)[number]) => papers?.filter((p) => f === 'all' || p.status === f).length ?? 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section>
        <div className="mb-3 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`chip px-3 py-1 capitalize ${filter === f ? 'bg-brand text-white' : 'bg-surface text-muted ring-1 ring-line'}`}>
              {f} ({count(f)})
            </button>
          ))}
        </div>
        {error && <p className="mb-3 text-sm text-bad">{error}</p>}
        {!papers && <p className="text-sm text-muted">Loading papers…</p>}
        {papers && !shown.length && <p className="card p-6 text-sm text-muted">No papers here yet.</p>}
        <ul className="grid gap-2">
          {shown.map((p) => (
            <li key={p.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <a href={p.url ?? (p.doi ? `https://doi.org/${p.doi}` : undefined)} target="_blank" rel="noreferrer" className="font-medium hover:text-brand">
                    {p.title}
                  </a>
                  <p className="mt-0.5 text-xs text-muted">
                    {authorLine(p.authors)} · {p.year ?? 'n.d.'}
                    {p.venue ? ` · ${p.venue}` : ''}
                    {p.cited_by !== null ? ` · cited ${p.cited_by}` : ''}
                  </p>
                </div>
                <select
                  aria-label="Screening decision"
                  className="input w-auto shrink-0 py-1 text-xs"
                  value={p.status}
                  onChange={(e) => setStatus(p, e.target.value as Paper['status'])}
                >
                  <option value="included">Included</option>
                  <option value="pending">Pending</option>
                  <option value="excluded">Excluded</option>
                </select>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="chip bg-bg text-muted">{p.has_full_text ? 'Full text (PDF)' : p.abstract ? 'Abstract' : 'No abstract'}</span>
                <span className="chip bg-bg text-muted">{p.source === 'search' ? p.providers.join(', ') : `Added: ${p.source}`}</span>
                {p.is_preprint && <span className="chip bg-warn-soft text-warn">Preprint</span>}
              </div>
              {p.screen_reason && <p className="mt-2 text-xs text-muted">Screening: {p.screen_reason}</p>}
              {p.abstract && (
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-xs text-brand">Abstract</summary>
                  <p className="mt-1 text-muted">{p.abstract}</p>
                </details>
              )}
            </li>
          ))}
        </ul>
      </section>
      <ImportPanel projectId={projectId} onDone={load} />
    </div>
  );
}

function ImportPanel({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [doi, setDoi] = useState('');
  const [bib, setBib] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ ok: true, text: await work() });
      onDone();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const addDoi = () =>
    run(async () => {
      const r = await api<{ created: boolean; paper: Paper }>(`/api/projects/${projectId}/papers`, { method: 'POST', json: { kind: 'doi', value: doi } });
      setDoi('');
      return r.created ? `Added: ${r.paper.title}` : 'That paper is already in this project (now included).';
    });

  const addBib = (text: string, name = '') =>
    run(async () => {
      const kind = /^\s*TY\s+-/m.test(text) || name.toLowerCase().endsWith('.ris') ? 'ris' : 'bibtex';
      const r = await api<{ records: number; created: number }>(`/api/projects/${projectId}/papers`, { method: 'POST', json: { kind, value: text } });
      setBib('');
      return `${r.records} records read, ${r.created} new papers added.`;
    });

  const addPdf = (file: File) =>
    run(async () => {
      const form = new FormData();
      form.set('file', file);
      const r = await api<{ created: boolean; paper: Paper }>(`/api/projects/${projectId}/papers/pdf`, { method: 'POST', body: form });
      return r.created ? `Added from PDF: ${r.paper.title}` : 'Matched an existing paper; its full text was attached.';
    });

  return (
    <aside className="card h-fit p-5">
      <h3 className="font-semibold">Add papers</h3>
      <p className="mt-1 text-xs text-muted">Papers you add are included directly. Run again to extract them and update the gaps.</p>
      <label className="label mt-4" htmlFor="doi">
        By DOI
      </label>
      <div className="flex gap-2">
        <input id="doi" className="input" value={doi} onChange={(e) => setDoi(e.target.value)} placeholder="10.1000/xyz123" />
        <button className="btn-ghost" disabled={busy || doi.trim().length < 6} onClick={addDoi}>
          Add
        </button>
      </div>
      <label className="label mt-4" htmlFor="bib">
        BibTeX or RIS
      </label>
      <textarea id="bib" className="input min-h-24 font-mono text-xs" value={bib} onChange={(e) => setBib(e.target.value)} placeholder="Paste records, or choose a .bib / .ris file below" />
      <div className="mt-2 flex items-center gap-2">
        <button className="btn-ghost" disabled={busy || bib.trim().length < 10} onClick={() => addBib(bib)}>
          Import
        </button>
        <label className="btn-ghost cursor-pointer">
          File…
          <input
            type="file"
            accept=".bib,.ris,.txt"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) addBib(await file.text(), file.name);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <label className="label mt-4">PDF (private, up to 25 MB)</label>
      <label className="btn-ghost w-full cursor-pointer">
        Choose PDF…
        <input
          type="file"
          accept="application/pdf"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) addPdf(file);
            e.target.value = '';
          }}
        />
      </label>
      {busy && <p className="mt-3 text-sm text-muted">Working…</p>}
      {message && <p className={`mt-3 text-sm ${message.ok ? 'text-ok' : 'text-bad'}`}>{message.text}</p>}
    </aside>
  );
}
