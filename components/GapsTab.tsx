'use client';

import { useCallback, useEffect, useState } from 'react';
import { GAP_TYPE_LABELS, originLabel, STATUS_HELP, STATUS_LABELS } from '@/lib/research/taxonomy';
import { api, authorLine, errorText, type Evidence, type Gap } from './api';

const STATUS_STYLE: Record<Gap['status'], string> = {
  candidate: 'bg-brand-soft text-brand',
  provisional: 'bg-warn-soft text-warn',
  supported: 'bg-ok-soft text-ok',
  partially_addressed: 'bg-warn-soft text-warn',
  addressed: 'bg-bg text-muted',
  rejected: 'bg-bad-soft text-bad',
};

export function GapsTab({ projectId, version, busy }: { projectId: string; version: number; busy: boolean }) {
  const [gaps, setGaps] = useState<Gap[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [own, setOwn] = useState('');

  const load = useCallback(() => {
    api<{ gaps: Gap[] }>(`/api/projects/${projectId}/gaps`)
      .then((d) => setGaps(d.gaps))
      .catch((e) => setError(errorText(e)));
  }, [projectId]);
  useEffect(load, [load, version]);

  const replace = (gap: Gap) => setGaps((list) => list?.map((g) => (g.id === gap.id ? { ...g, ...gap } : g)) ?? null);

  async function addOwn(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api(`/api/projects/${projectId}/gaps`, { method: 'POST', json: { statement: own } });
      setOwn('');
      load();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div>
      {error && <p className="mb-3 text-sm text-bad">{error}</p>}
      {!gaps && <p className="text-sm text-muted">Loading gaps…</p>}
      {gaps?.length === 0 && (
        <p className="card p-6 text-sm text-muted">
          {busy ? 'Gaps appear here when the run reaches its last stage.' : 'No gap candidates yet. Run the project, or add more papers and run again.'}
        </p>
      )}
      <ul className="grid gap-3">
        {gaps?.map((g) => (
          <GapCard key={g.id} gap={g} onChange={replace} onDelete={load} />
        ))}
      </ul>
      <form onSubmit={addOwn} className="card mt-6 p-4">
        <label className="label" htmlFor="own">
          Add your own gap to check
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input id="own" className="input" value={own} onChange={(e) => setOwn(e.target.value)} minLength={10} maxLength={1000} placeholder="Describe the gap in one sentence" />
          <button className="btn-ghost shrink-0" disabled={own.trim().length < 10}>
            Add gap
          </button>
        </div>
      </form>
    </div>
  );
}

function GapCard({ gap, onChange, onDelete }: { gap: Gap; onChange: (g: Gap) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const [evidence, setEvidence] = useState<Evidence[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || evidence) return;
    api<{ evidence: Evidence[] }>(`/api/gaps/${gap.id}`)
      .then((d) => setEvidence(d.evidence))
      .catch((e) => setError(errorText(e)));
  }, [open, evidence, gap.id]);

  async function patch(json: Partial<Pick<Gap, 'status' | 'saved'>>) {
    try {
      const { gap: next } = await api<{ gap: Gap }>(`/api/gaps/${gap.id}`, { method: 'PATCH', json });
      onChange(next);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function check() {
    setChecking(true);
    setError(null);
    try {
      const { gap: next } = await api<{ gap: Gap }>(`/api/gaps/${gap.id}/check`, { method: 'POST' });
      onChange(next);
      setOpen(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setChecking(false);
    }
  }

  async function remove() {
    if (!confirm('Delete this gap?')) return;
    await api(`/api/gaps/${gap.id}`, { method: 'DELETE' });
    onDelete();
  }

  const quotes = new Map(gap.check_result?.quotes.map((q) => [q.id, q.quote]) ?? []);

  return (
    <li className="card p-4">
      <div className="flex items-start justify-between gap-3">
        <button className="min-w-0 text-left" onClick={() => setOpen((o) => !o)}>
          <p className="font-medium">{gap.title}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <span className={`chip ${STATUS_STYLE[gap.status]}`} title={STATUS_HELP[gap.status]}>
              {STATUS_LABELS[gap.status]}
            </span>
            <span className="chip bg-bg text-muted">{originLabel(gap.origin, gap.described_by)}</span>
            {gap.types.map((t) => (
              <span key={t} className="chip bg-bg text-muted">
                {GAP_TYPE_LABELS[t as keyof typeof GAP_TYPE_LABELS] ?? t}
              </span>
            ))}
            {gap.evidence_count ? <span className="chip bg-bg text-muted">{gap.evidence_count} sources</span> : null}
          </div>
        </button>
        <button
          aria-label={gap.saved ? 'Unsave gap' : 'Save gap'}
          title={gap.saved ? 'Saved' : 'Save'}
          className={`shrink-0 text-xl leading-none ${gap.saved ? 'text-brand' : 'text-muted/50 hover:text-brand'}`}
          onClick={() => patch({ saved: !gap.saved })}
        >
          {gap.saved ? '★' : '☆'}
        </button>
      </div>

      {open && (
        <div className="mt-4 grid gap-3 border-t border-line pt-4 text-sm">
          <p>{gap.statement}</p>
          {gap.known && <Field label="What the evidence shows">{gap.known}</Field>}
          {gap.unresolved && gap.unresolved !== gap.statement && <Field label="Open question">{gap.unresolved}</Field>}
          {gap.why_matters && <Field label="Why it may matter">{gap.why_matters}</Field>}
          {gap.boundaries && <Field label="Boundaries">{gap.boundaries}</Field>}

          <div>
            <p className="font-medium">Evidence</p>
            {!evidence && !error && <p className="text-muted">Loading…</p>}
            {evidence?.length === 0 && <p className="text-muted">No source papers linked (your own gap).</p>}
            <ul className="mt-1 grid gap-2">
              {evidence?.map((e) => (
                <li key={e.id} className="rounded-lg bg-bg p-3">
                  <a href={e.paper_doi ? `https://doi.org/${e.paper_doi}` : (e.paper_url ?? undefined)} target="_blank" rel="noreferrer" className="font-medium hover:text-brand">
                    {e.paper_title}
                  </a>
                  <p className="text-xs text-muted">
                    {authorLine(e.paper_authors)} · {e.paper_year ?? 'n.d.'}
                  </p>
                  {e.quote && (
                    <blockquote className="mt-2 border-l-2 border-brand pl-3 font-serif text-ink">
                      “{e.quote}” <span className="font-sans text-xs text-muted">({e.basis.replace('_', ' ')})</span>
                    </blockquote>
                  )}
                  {e.note && <p className="mt-1 text-xs text-muted">{e.note}</p>}
                </li>
              ))}
            </ul>
          </div>

          {gap.check_result && (
            <div>
              <p className="font-medium">Literature check {gap.checked_at ? `· ${new Date(gap.checked_at).toLocaleDateString()}` : ''}</p>
              <p className="text-muted">{gap.check_result.note}</p>
              <p className="mt-1 text-xs text-muted">
                Searched: {gap.check_result.searched.map((s) => `"${s.query}" (${s.status === 'ok' ? `${s.found} results` : 'failed'})`).join('; ')}
              </p>
              {gap.check_result.found.length > 0 && (
                <ul className="mt-2 grid gap-1.5">
                  {gap.check_result.found.map((f) => (
                    <li key={f.id}>
                      <a href={f.url || undefined} target="_blank" rel="noreferrer" className="hover:text-brand">
                        {f.title}
                      </a>{' '}
                      <span className="text-xs text-muted">({f.year ?? 'n.d.'})</span>
                      {quotes.get(f.id) && <p className="text-xs text-muted">“{quotes.get(f.id)}”</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-3 text-sm text-bad">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn-ghost" onClick={check} disabled={checking}>
          {checking ? 'Checking… (up to a minute)' : gap.check_result ? 'Check again' : 'Check against the literature'}
        </button>
        <select aria-label="Gap status" className="input w-auto py-1.5 text-sm" value={gap.status} onChange={(e) => patch({ status: e.target.value as Gap['status'] })}>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button className="btn-ghost" onClick={() => setOpen((o) => !o)}>
          {open ? 'Less' : 'Details'}
        </button>
        <button className="ml-auto text-sm text-muted hover:text-bad" onClick={remove}>
          Delete
        </button>
      </div>
    </li>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="font-medium">{label}</p>
      <p className="text-muted">{children}</p>
    </div>
  );
}
