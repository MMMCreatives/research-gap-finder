'use client';

import { useRouter } from '@/lib/nav';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  FileText,
  FileUp,
  Paperclip,
  Search,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/client/api';
import { cx, MenuItem, Popover } from './ui';
import { Select } from './Select';

type LibraryPaper = { id: string; title: string; year: number | null; project_title: string | null };
const MAX_PDF = 20 * 1024 * 1024;

type Mode = 'discover' | 'validate' | 'novelty';
const COPY: Record<
  Mode,
  { placeholder: string; statement?: string; cta: string }
> = {
  discover: {
    placeholder: 'Type your research topic or question…',
    cta: 'Find gaps',
  },
  validate: {
    placeholder: 'Topic, e.g. generative AI in university education',
    statement:
      'The gap you want to check, e.g. "No studies examine long-term effects on independent learning in low-resource universities."',
    cta: 'Check gap',
  },
  novelty: {
    placeholder: 'Topic, e.g. remote work and sleep',
    statement:
      'Describe the study you propose: population, setting, method and outcome.',
    cta: 'Check novelty',
  },
};

/** One-click examples: clicking a chip fills the topic and starts a run. */
export const EXAMPLES = [
  { field: 'Education', topic: 'AI in higher education' },
  { field: 'Nursing', topic: 'Nurse burnout after COVID-19' },
  { field: 'Psychology', topic: 'Mental health among university students' },
  { field: 'Business', topic: 'Remote work and employee productivity' },
  { field: 'Environment', topic: 'Renewable energy adoption in rural households' },
];

export function DiscoverForm({
  mode = 'discover',
  compact = false,
  examples = true,
}: {
  mode?: Mode;
  compact?: boolean;
  examples?: boolean;
}) {
  const router = useRouter();
  const [topic, setTopic] = useState('');
  const [statement, setStatement] = useState('');
  const [depth, setDepth] = useState<'quick' | 'deep' | 'comprehensive'>(
    'quick',
  );
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [picked, setPicked] = useState<LibraryPaper[]>([]);
  const [menuView, setMenuView] = useState<'menu' | 'library'>('menu');
  const [library, setLibrary] = useState<LibraryPaper[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  // A project created for an attachment run is reused on retry so a failed upload never duplicates it.
  const creation = useRef<{ id?: string; key?: string }>({});
  const copy = COPY[mode];
  const attached = files.length + picked.length;

  function addFiles(list: FileList | null) {
    const chosen = Array.from(list ?? []);
    const tooBig = chosen.filter((f) => f.size > MAX_PDF);
    setError(tooBig.length ? `${tooBig.map((f) => f.name).join(', ')}: upload at most 20 MB per PDF.` : null);
    setFiles((current) => [
      ...current,
      ...chosen.filter(
        (f) => f.size <= MAX_PDF && !current.some((c) => c.name === f.name && c.size === f.size),
      ),
    ]);
  }

  const togglePicked = (paper: LibraryPaper) =>
    setPicked((current) =>
      current.some((p) => p.id === paper.id)
        ? current.filter((p) => p.id !== paper.id)
        : [...current, paper],
    );

  const moreOptionsHref = () => {
    const params = new URLSearchParams({ topic, mode });
    if (statement) params.set('statement', statement);
    return `/app/new?${params}`;
  };

  /** Signed-in run with attached papers: create, attach, then start, so the run sees every paper. */
  async function runWithPapers(value: string) {
    creation.current.key ??= crypto.randomUUID();
    if (!creation.current.id) {
      setProgress('Creating project…');
      const created = await api<{ project: { id: string } }>('/api/projects', {
        method: 'POST',
        headers: { 'idempotency-key': creation.current.key },
        json: { topic: value, mode, statement: statement || undefined, depth, start: false },
      });
      creation.current.id = created.project.id;
    }
    const id = creation.current.id;
    const pending = [...files];
    for (const [i, file] of pending.entries()) {
      setProgress(`Uploading ${i + 1} of ${pending.length}…`);
      const data = new FormData();
      data.set('file', file);
      await api(`/api/projects/${id}/intake`, { method: 'POST', body: data });
      // Drop each file once stored, so a retry only resends what failed.
      setFiles((current) => current.filter((f) => f !== file));
    }
    if (picked.length) {
      setProgress('Adding papers from your library…');
      await api(`/api/projects/${id}/intake`, {
        method: 'POST',
        json: { kind: 'library', ids: picked.map((p) => p.id) },
      });
      setPicked([]);
    }
    setProgress('Starting…');
    await api(`/api/projects/${id}/jobs`, {
      method: 'POST',
      json: { depth },
      headers: { 'idempotency-key': `initial:${id}` },
    });
    return id;
  }

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => setSignedIn(Boolean(d.user)))
      .catch(() => {});
    // Restore an unsent draft (e.g. after returning from sign-in).
    try {
      const draft = JSON.parse(sessionStorage.getItem('rg-draft') || 'null');
      if (draft?.mode === mode)
        queueMicrotask(() => {
          setTopic(draft.topic ?? '');
          setStatement(draft.statement ?? '');
        });
    } catch {
      /* storage unavailable */
    }
  }, [mode]);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        'rg-draft',
        JSON.stringify({ mode, topic, statement }),
      );
    } catch {
      /* storage unavailable */
    }
  }, [mode, topic, statement]);

  async function submit(event?: React.FormEvent, topicOverride?: string) {
    event?.preventDefault();
    if (busy) return;
    setError(null);
    const value = topicOverride ?? topic;
    if (value.trim().length < 3)
      return setError('Enter a topic of at least 3 characters.');
    if (copy.statement && statement.trim().length < 10)
      return setError(
        mode === 'novelty'
          ? 'Describe the study you propose.'
          : 'Write the gap you want to check.',
      );
    setBusy(true);
    if (signedIn && (attached || creation.current.id)) {
      try {
        const id = await runWithPapers(value);
        try {
          sessionStorage.removeItem('rg-draft');
        } catch {
          /* ignore */
        }
        router.push(`/app/project/${id}/overview`);
      } catch (e) {
        setError(
          creation.current.id
            ? `${(e as ApiError).message} Your project is saved; try again to finish adding papers.`
            : (e as ApiError).message,
        );
        setProgress(null);
        setBusy(false);
      }
      return;
    }
    try {
      const result = await api<{ projectId: string; signedIn: boolean }>(
        '/api/discover',
        {
          method: 'POST',
          json: {
            topic: value,
            mode,
            statement: statement || undefined,
            depth: signedIn ? depth : 'quick',
          },
          idempotent: true,
        },
      );
      try {
        sessionStorage.removeItem('rg-draft');
      } catch {
        /* ignore */
      }
      router.push(
        result.signedIn
          ? `/app/project/${result.projectId}/overview`
          : `/results/${result.projectId}`,
      );
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className={cx(
        'w-full',
        compact
          ? ''
          : 'rounded-xl border border-line bg-surface p-3 shadow-[0_8px_30px_rgba(0,0,0,0.08)] sm:p-5',
      )}
      aria-label={copy.cta}
    >
      <label htmlFor={`topic-${mode}`} className="sr-only">
        Research topic
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          id={`topic-${mode}`}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          maxLength={300}
          placeholder={copy.placeholder}
          className="h-14 w-full rounded-xl border border-line bg-surface pl-12 pr-4 text-[16px] placeholder:text-muted/80 focus:border-line-strong focus:ring-4 focus:ring-black/5 focus:outline-none"
        />
      </div>
      {copy.statement && (
        <>
          <label htmlFor={`statement-${mode}`} className="sr-only">
            {mode === 'novelty' ? 'Proposed study' : 'Gap statement'}
          </label>
          <textarea
            id={`statement-${mode}`}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            maxLength={1500}
            rows={3}
            placeholder={copy.statement}
            className="mt-3 w-full rounded-xl border border-line bg-surface px-4 py-3 text-[15px] placeholder:text-muted/80 focus:border-line-strong focus:ring-4 focus:ring-black/5 focus:outline-none"
          />
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {signedIn && (
          <div className="flex items-center gap-2 max-sm:w-full">
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Popover
              label="Add papers"
              className="w-80 max-w-[calc(100vw-2rem)]"
              trigger={({ open, toggle }) => (
                <button
                  type="button"
                  aria-expanded={open}
                  disabled={busy}
                  onClick={() => {
                    if (!open) setMenuView('menu');
                    toggle();
                  }}
                  className="inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-3 text-sm font-medium hover:border-line-strong hover:bg-hover disabled:opacity-60 max-sm:min-h-11"
                >
                  <Paperclip className="size-4" aria-hidden /> Add papers
                  {attached > 0 && (
                    <span className="rounded-full bg-ink px-1.5 text-[11px] text-white tabular-nums">
                      {attached}
                    </span>
                  )}
                </button>
              )}
            >
              {(close) =>
                menuView === 'menu' ? (
                  <>
                    <MenuItem
                      icon={<FileUp />}
                      onClick={() => {
                        close();
                        fileInput.current?.click();
                      }}
                    >
                      Upload PDFs
                    </MenuItem>
                    <MenuItem icon={<Settings2 />} href={moreOptionsHref()} onClick={close}>
                      DOI, BibTeX or RIS…
                    </MenuItem>
                  </>
                ) : (
                  <div className="p-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setMenuView('menu')}
                        aria-label="Back"
                        className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-hover"
                      >
                        <ArrowLeft className="size-4" aria-hidden />
                      </button>
                      <input
                        aria-label="Search your library"
                        value={libraryQuery}
                        onChange={(e) => setLibraryQuery(e.target.value)}
                        placeholder="Search your library"
                        className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-sm focus:border-line-strong focus:outline-none"
                      />
                    </div>
                    <div className="mt-1 max-h-64 overflow-y-auto">
                      {libraryError ? (
                        <p role="alert" className="p-2 text-sm text-danger">{libraryError}</p>
                      ) : !library ? (
                        <p className="p-2 text-sm text-muted">Loading…</p>
                      ) : library.length === 0 ? (
                        <p className="p-2 text-sm text-muted">
                          Papers you include in your projects appear here.
                        </p>
                      ) : (
                        library
                          .filter((p) => p.title.toLowerCase().includes(libraryQuery.trim().toLowerCase()))
                          .map((p) => (
                            <label
                              key={p.id}
                              className="flex min-h-10 cursor-pointer items-start gap-2 rounded-lg p-2 hover:bg-hover"
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 size-4 shrink-0"
                                checked={picked.some((x) => x.id === p.id)}
                                onChange={() => togglePicked(p)}
                              />
                              <span className="min-w-0">
                                <span className="line-clamp-2 text-sm">{p.title}</span>
                                <span className="block truncate text-[12px] text-muted">
                                  {[p.year, p.project_title].filter(Boolean).join(' · ')}
                                </span>
                              </span>
                            </label>
                          ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={close}
                      className="mt-1 min-h-9 w-full rounded-lg bg-ink text-sm font-medium text-white hover:bg-ink-strong"
                    >
                      Done{picked.length ? ` (${picked.length} selected)` : ''}
                    </button>
                  </div>
                )
              }
            </Popover>
            <Select
              aria-label="Depth"
              prefix="Depth"
              className="font-medium max-sm:flex-1 sm:w-52"
              value={depth}
              onChange={setDepth}
              options={[
                { value: 'quick', label: 'Quick' },
                { value: 'deep', label: 'Deep (hosted edition)', disabled: true },
                { value: 'comprehensive', label: 'Comprehensive (hosted edition)', disabled: true },
              ]}
            />
          </div>
        )}
        {!signedIn && (
          <p className="flex items-center gap-1.5 text-[13px] text-muted max-sm:order-last max-sm:w-full max-sm:justify-center">
            <Check className="size-4 text-brand" aria-hidden />
            Free · No sign-up needed · Every gap links to its paper
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink px-5 text-sm font-medium text-white hover:bg-ink-strong disabled:opacity-60 max-sm:w-full max-sm:justify-center shadow-sm"
        >
          <Sparkles className="size-4" aria-hidden />{' '}
          {busy ? (progress ?? 'Starting…') : copy.cta}{' '}
          <ArrowRight className="size-4" aria-hidden />
        </button>
      </div>
      {signedIn && attached > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Attached papers">
          {[
            ...files.map((f) => ({ key: `f:${f.name}:${f.size}`, icon: FileText, label: f.name, remove: () => setFiles((c) => c.filter((x) => x !== f)) })),
            ...picked.map((p) => ({ key: `p:${p.id}`, icon: BookOpen, label: p.title, remove: () => togglePicked(p) })),
          ].map(({ key, icon: Icon, label, remove }) => (
            <li
              key={key}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-background py-1 pl-2 pr-1 text-[13px]"
            >
              <Icon className="size-3.5 shrink-0 text-muted" aria-hidden />
              <span className="max-w-[16rem] truncate" title={label}>{label}</span>
              <button
                type="button"
                disabled={busy}
                onClick={remove}
                aria-label={`Remove ${label}`}
                className="inline-flex size-6 items-center justify-center rounded hover:bg-hover disabled:opacity-60"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {examples && mode === 'discover' && (
        <div className="mt-3 sm:mt-4">
          <p className="text-[13px] leading-relaxed text-muted sm:text-sm">
            Try an example:{' '}
            {EXAMPLES.map(({ field, topic: example }, i) => (
              <span key={example}>
                {i > 0 && <span aria-hidden> · </span>}
                <button
                  type="button"
                  disabled={busy}
                  title={field}
                  onClick={() => {
                    setTopic(example);
                    void submit(undefined, example);
                  }}
                  className="text-foreground underline decoration-line-strong underline-offset-4 hover:decoration-current disabled:opacity-60"
                >
                  {example}
                </button>
              </span>
            ))}
          </p>
          {!signedIn && (
            <p className="mt-3 text-[12px] text-muted">
              Have your own PDFs?{' '}
              <a
                href="/signup?next=/app/new"
                className="text-foreground underline decoration-line-strong underline-offset-4 hover:decoration-current"
              >
                Sign up to add papers
              </a>
            </p>
          )}
        </div>
      )}
    </form>
  );
}
