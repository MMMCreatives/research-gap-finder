'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, errorText, type ProjectSummary, type Run } from './api';
import { GapsTab } from './GapsTab';
import { MatrixTab } from './MatrixTab';
import { PapersTab } from './PapersTab';
import { HOSTED_URL } from '@/lib/site';

const TABS = ['gaps', 'papers', 'matrix', 'export'] as const;
type Tab = (typeof TABS)[number];
const STAGES: Record<string, string> = {
  plan: 'Planning searches',
  search: 'Searching sources',
  screen: 'Screening abstracts',
  extract: 'Extracting the matrix',
  gaps: 'Detecting gaps',
  check: 'Checking your gap',
};

export function ProjectWorkspace({ id }: { id: string }) {
  const router = useRouter();
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [ai, setAi] = useState(false);
  const [tab, setTab] = useState<Tab>('gaps');
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Reloads whenever a run finishes (version changes).
  useEffect(() => {
    let live = true;
    api<{ project: ProjectSummary; run: Run | null; ai: boolean }>(`/api/projects/${id}`)
      .then((data) => {
        if (!live) return;
        setProject(data.project);
        setRun(data.run);
        setAi(data.ai);
      })
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id, version]);

  const active = run?.status === 'queued' || run?.status === 'running';
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(async () => {
      try {
        const { run: next } = await api<{ run: Run | null }>(`/api/projects/${id}/runs`);
        setRun(next);
        if (next && next.status !== 'queued' && next.status !== 'running') setVersion((v) => v + 1);
      } catch {
        // Keep polling; a transient error should not stop progress updates.
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [active, id]);

  async function startRun() {
    setError(null);
    try {
      const { run: started } = await api<{ run: Run }>(`/api/projects/${id}/runs`, { method: 'POST' });
      setRun(started);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function remove() {
    if (!confirm('Delete this project with all its papers, matrix and gaps? This cannot be undone.')) return;
    await api(`/api/projects/${id}`, { method: 'DELETE' });
    router.push('/');
  }

  if (error && !project) return <p className="card border-bad/30 bg-bad-soft p-4 text-sm text-bad">{error}</p>;
  if (!project) return <p className="text-sm text-muted">Loading project…</p>;

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm text-muted">{project.mode === 'validate' ? 'Validate a gap' : 'Discover gaps'}</p>
          <h1 className="font-serif text-2xl font-semibold tracking-tight">{project.title}</h1>
          {project.statement && <p className="mt-2 max-w-3xl text-sm text-muted">Your gap: {project.statement}</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          <button className="btn-primary" onClick={startRun} disabled={active}>
            {active ? 'Running…' : run ? 'Run again' : 'Run'}
          </button>
          <button className="btn-danger" onClick={remove}>
            Delete
          </button>
        </div>
      </div>

      {!ai && (
        <p className="mt-4 rounded-lg bg-warn-soft px-4 py-2.5 text-sm text-warn">
          No model is configured, so planning, screening, extraction and gap detection use rules only, and gap checks are not judged.
          Set <code>LLM_API_KEY</code> to enable AI steps.
        </p>
      )}
      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
      {run && <RunPanel run={run} />}

      <div className="mt-6 flex gap-1 border-b border-line" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm capitalize ${tab === t ? 'border-brand font-medium text-brand' : 'border-transparent text-muted hover:text-ink'}`}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="mt-5">
        {tab === 'gaps' && <GapsTab projectId={id} version={version} busy={active} />}
        {tab === 'papers' && <PapersTab projectId={id} version={version} />}
        {tab === 'matrix' && <MatrixTab projectId={id} version={version} />}
        {tab === 'export' && <ExportTab projectId={id} />}
      </div>
    </div>
  );
}

function RunPanel({ run }: { run: Run }) {
  const active = run.status === 'queued' || run.status === 'running';
  const [open, setOpen] = useState(false);
  return (
    <div className="card mt-4 p-4">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm">
          {active ? (
            <>
              <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-brand" />
              {STAGES[run.stage ?? ''] ?? 'Starting'}…
            </>
          ) : run.status === 'failed' ? (
            <span className="text-bad">Run failed: {run.error}</span>
          ) : (
            <span className="text-ok">Last run finished {run.finished_at ? new Date(run.finished_at).toLocaleString() : ''}</span>
          )}
          <span className="ml-2 text-muted">· {run.ai ? 'AI + rules' : 'rules only'}</span>
        </p>
        <button className="text-sm text-brand hover:underline" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide log' : 'Show log'}
        </button>
      </div>
      {open && (
        <ol className="mt-3 max-h-56 space-y-1 overflow-auto border-t border-line pt-3 font-mono text-xs text-muted">
          {run.log.map((entry, i) => (
            <li key={i}>
              {new Date(entry.at).toLocaleTimeString()} {entry.message}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ExportTab({ projectId }: { projectId: string }) {
  const formats = [
    { id: 'markdown', label: 'Gap report (Markdown)', detail: 'Every open gap with its evidence quotes and literature check.' },
    { id: 'csv', label: 'Evidence matrix (CSV)', detail: 'Included papers with each extracted value and its exact passage.' },
    { id: 'bibtex', label: 'Bibliography (BibTeX)', detail: 'Included papers, for LaTeX, Zotero or Mendeley.' },
    { id: 'ris', label: 'Bibliography (RIS)', detail: 'Included papers, for EndNote, Zotero or Mendeley.' },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {formats.map((f) => (
        <a key={f.id} href={`/api/projects/${projectId}/export?format=${f.id}`} className="card block p-4 hover:border-brand/40">
          <p className="font-medium">{f.label}</p>
          <p className="mt-1 text-sm text-muted">{f.detail}</p>
        </a>
      ))}
      <div className="card bg-brand-soft p-4 sm:col-span-2">
        <p className="font-medium">Need PDF or Word reports, proposals or literature-review chapters?</p>
        <p className="mt-1 text-sm text-muted">
          The hosted edition adds eight report types, full-text runs, monitoring of new evidence and Zotero/Mendeley sync.{' '}
          <a className="text-brand hover:underline" href={HOSTED_URL} target="_blank" rel="noreferrer">
            See researchgapfinder.com
          </a>
        </p>
      </div>
    </div>
  );
}
