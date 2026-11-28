'use client';

import { useRouter, useSearchParams } from '@/lib/nav';
import { useEffect, useState, useRef } from 'react';
import { api, ApiError } from '@/lib/client/api';
import { useMe } from '@/components/app/AppShell';
import {
  Button,
  Card,
  ErrorState,
  Field,
  inputClass,
  PageHeader,
  cx,
  Select,
} from '@/components/ui';
import { runCeilings, planOf } from '@/lib/plans';
import { isOssMode } from '@/lib/edition';
import { HostedBadge } from '@/components/Hosted';

const MODES = [
  {
    id: 'discover',
    label: 'Research gap discovery',
    detail: 'Find unresolved questions in a topic.',
  },
  {
    id: 'validate',
    label: 'Validate a gap',
    detail: 'Check whether a gap you have in mind still exists.',
    statement: 'The gap you want to check',
  },
  {
    id: 'novelty',
    label: 'Novelty check',
    detail: 'Find studies similar to a study you propose.',
    statement: 'Your proposed study (population, setting, method, outcome)',
  },
  {
    id: 'contradiction',
    label: 'Contradiction finder',
    detail: 'Comparable studies with conflicting findings.',
  },
  {
    id: 'methodology',
    label: 'Methodology gap finder',
    detail: 'Missing or weak designs, measures and methods.',
  },
  {
    id: 'topic',
    label: 'Feasible topic finder',
    detail: 'Gaps that suit your level, time and data access.',
  },
  {
    id: 'paper',
    label: 'Analyze a paper',
    detail: 'Start with a PDF or DOI and investigate related work.',
  },
  {
    id: 'collection',
    label: 'Analyze a collection',
    detail: 'Compare uploaded papers and imported bibliographies.',
  },
  {
    id: 'bridge',
    label: 'Interdisciplinary bridge',
    detail: 'Connect two fields. Enter both concepts in your topic.',
  },
  {
    id: 'emerging',
    label: 'Emerging research',
    detail: 'Investigate recent studies and early research signals.',
  },
] as const;
type ModeId = (typeof MODES)[number]['id'];

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export function NewProject() {
  const router = useRouter();
  const params = useSearchParams();
  const { me } = useMe();
  const plan = planOf(me?.user?.plan);
  const [mode, setMode] = useState<ModeId>(
    (MODES.find((m) => m.id === params.get('mode') && isOssMode(m.id))?.id ??
      'discover') as ModeId,
  );
  const [form, setForm] = useState({
    topic: params.get('topic') ?? '',
    title: '',
    objective: '',
    statement: params.get('statement') ?? '',
    discipline: '',
    level: me?.user?.level ?? '',
    depth: 'quick',
    groups: ['papers'] as string[],
    fromYear: '',
    toYear: '',
    population: '',
    region: '',
    methodology: '',
    inclusion: '',
    exclusion: '',
    queries: '',
    time: '',
    budget: '',
    dataAccess: '',
    skills: '',
    ethics: '',
    dois: '',
  });
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [bib, setBib] = useState('');
  const [bibFormat, setBibFormat] = useState('bibtex');
  const creation = useRef<{ id?: string; key?: string }>({});
  const [createdId, setCreatedId] = useState<string | null>(null);
  const set =
    (key: keyof typeof form) =>
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const current = MODES.find((m) => m.id === mode)!;
  const ceilings = runCeilings(form.depth as 'quick', plan.id);

  // Preserve the draft across reloads and sign-in.
  useEffect(() => {
    const restore = () => {
      try {
        const d = JSON.parse(sessionStorage.getItem('rg-new') || 'null');
        if (d && !params.get('topic')) setForm((f) => ({ ...f, ...d }));
      } catch {}
    };
    queueMicrotask(restore);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      sessionStorage.setItem('rg-new', JSON.stringify(form));
    } catch {
      /* ignore */
    }
  }, [form]);

  async function submit(start: boolean) {
    setBusy(true);
    setError(null);
    try {
      const year = (v: string) => (v ? Number(v) : undefined);
      creation.current.key ??= crypto.randomUUID();
      const result = creation.current.id
        ? { project: { id: creation.current.id } }
        : await api<{ project: { id: string } }>('/api/projects', {
            method: 'POST',
            headers: { 'idempotency-key': creation.current.key },
            json: {
              topic: form.topic,
              title: form.title || undefined,
              mode,
              objective: form.objective || undefined,
              statement: 'statement' in current ? form.statement : undefined,
              discipline: form.discipline || undefined,
              level: form.level || undefined,
              depth: form.depth,
              start: false,
              scope: {
                groups: form.groups,
                fromYear: year(form.fromYear),
                toYear: year(form.toYear),
                population: form.population || undefined,
                region: form.region || undefined,
                methodology: form.methodology || undefined,
                inclusion: lines(form.inclusion),
                exclusion: lines(form.exclusion),
                queries: lines(form.queries).length
                  ? lines(form.queries)
                  : undefined,
                constraints: {
                  time: form.time || undefined,
                  budget: form.budget || undefined,
                  dataAccess: form.dataAccess || undefined,
                  skills: form.skills || undefined,
                  ethics: form.ethics || undefined,
                },
              },
            },
          });
      creation.current.id = result.project.id;
      setCreatedId(result.project.id);
      // Seed papers supplied by DOI (each is added with provenance "added by you").
      for (const doi of lines(form.dois).slice(0, 25)) {
        await api(`/api/projects/${result.project.id}/papers`, {
          method: 'POST',
          json: { doi },
        });
      }
      for (const file of files) {
        const data = new FormData();
        data.set('file', file);
        await api(`/api/projects/${result.project.id}/intake`, {
          method: 'POST',
          body: data,
        });
      }
      if (bib.trim())
        await api(`/api/projects/${result.project.id}/intake`, {
          method: 'POST',
          json: { kind: 'bibliography', text: bib, format: bibFormat },
        });
      if (start)
        await api(`/api/projects/${result.project.id}/jobs`, {
          method: 'POST',
          json: { depth: form.depth },
          headers: { 'idempotency-key': `initial:${result.project.id}` },
        });
      try {
        sessionStorage.removeItem('rg-new');
      } catch {
        /* ignore */
      }
      router.push(
        `/app/project/${result.project.id}/${start ? 'overview' : 'scope'}`,
      );
    } catch (e) {
      setError(e as ApiError);
      setBusy(false);
    }
  }

  const depthAllowed = (d: string) =>
    (plan.allowance as Record<string, number>)[d] > 0;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 lg:px-8 lg:py-7">
      <PageHeader
        title="New research"
        subtitle="Describe what you want to investigate. You can edit the scope and search plan before running."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(true);
        }}
        className="space-y-6"
      >
        <Card className="p-5">
          <h2 className="font-semibold">What do you want to do?</h2>
          <div
            className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
            role="radiogroup"
            aria-label="Task mode"
          >
            {MODES.map((m) => (
              <button
                type="button"
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                aria-disabled={!isOssMode(m.id)}
                onClick={() => isOssMode(m.id) && setMode(m.id)}
                className={cx(
                  'rounded-lg border p-3 text-left',
                  mode === m.id
                    ? 'border-brand bg-soft'
                    : isOssMode(m.id)
                      ? 'border-line hover:border-brand'
                      : 'cursor-not-allowed border-line opacity-60',
                )}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                  {m.label}
                  {!isOssMode(m.id) && <HostedBadge />}
                </span>
                <span className="mt-0.5 block text-[12px] text-muted">
                  {m.detail}
                </span>
              </button>
            ))}
          </div>
        </Card>
        <Card className="space-y-4 p-5">
          <Field label="Topic or research question" id="topic">
            <input
              id="topic"
              required
              minLength={3}
              maxLength={300}
              value={form.topic}
              onChange={set('topic')}
              className={inputClass}
              placeholder="e.g. Generative AI and independent learning in universities"
            />
          </Field>
          {'statement' in current && (
            <Field label={current.statement} id="statement">
              <textarea
                id="statement"
                required
                rows={3}
                maxLength={1500}
                value={form.statement}
                onChange={set('statement')}
                className={inputClass}
              />
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project title (optional)" id="title">
              <input
                id="title"
                value={form.title}
                onChange={set('title')}
                className={inputClass}
              />
            </Field>
            <Field label="Objective (optional)" id="objective">
              <input
                id="objective"
                value={form.objective}
                onChange={set('objective')}
                className={inputClass}
                placeholder="e.g. find a thesis direction"
              />
            </Field>
            <Field
              label="Discipline"
              id="discipline"
              hint="Leave blank to detect it from the topic."
            >
              <input
                id="discipline"
                value={form.discipline}
                onChange={set('discipline')}
                className={inputClass}
              />
            </Field>
            <Field
              label="Academic level"
              id="level"
              hint="Changes presentation and feasibility advice, never the evidence standard."
            >
              <Select
                id="level"
                value={form.level}
                onChange={(v) => setForm((f) => ({ ...f, level: v }))}
                options={[
                  { value: '', label: 'Not specified' },
                  { value: 'undergraduate', label: 'Undergraduate' },
                  { value: 'masters', label: 'Master’s' },
                  { value: 'phd', label: 'PhD' },
                  { value: 'academic', label: 'Academic' },
                  { value: 'independent', label: 'Independent researcher' },
                ]}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="text-[13px] font-medium">Depth</legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              {(['quick', 'deep', 'comprehensive'] as const).map((d) => (
                <label
                  key={d}
                  className={cx(
                    'flex cursor-pointer gap-2 rounded-lg border p-3 text-sm',
                    form.depth === d ? 'border-brand bg-soft' : 'border-line',
                    !depthAllowed(d) && 'cursor-not-allowed opacity-60',
                  )}
                >
                  <input
                    type="radio"
                    name="depth"
                    value={d}
                    checked={form.depth === d}
                    disabled={!depthAllowed(d)}
                    onChange={set('depth')}
                  />
                  <span>
                    <span className="block font-semibold capitalize">{d}</span>
                    <span className="text-[12px] text-muted">
                      {depthAllowed(d)
                        ? `${runCeilings(d, plan.id).analyzed} papers analysed, ${runCeilings(d, plan.id).fullText ? 'open full text' : 'abstracts'}`
                        : 'Hosted edition (full text)'}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-1 text-[12px] text-muted">
              Ceilings for this depth: {ceilings.screened} screened,{' '}
              {ceilings.queries} queries, {ceilings.candidates} gaps challenged
              with up to {ceilings.validationSearches} searches each. Runs stop
              early when evidence is sufficient.
            </p>
          </fieldset>
          <fieldset>
            <legend className="text-[13px] font-medium">Sources</legend>
            <div className="mt-1 flex flex-wrap gap-3 text-sm">
              {[
                ['papers', 'All disciplines (OpenAlex, Semantic Scholar, Crossref)'],
                ['medical', 'Biomedical (PubMed, Europe PMC)'],
                ['preprints', 'Preprints (arXiv, Europe PMC, OpenReview)'],
              ].map(([id, label]) => (
                <label key={id} className="flex min-h-10 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.groups.includes(id)}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        groups: e.target.checked
                          ? [...f.groups, id]
                          : f.groups.filter((g) => g !== id).length
                            ? f.groups.filter((g) => g !== id)
                            : f.groups,
                      }))
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </Card>
        <Card className="p-5">
          <button
            type="button"
            onClick={() => setAdvanced(!advanced)}
            aria-expanded={advanced}
            className="font-semibold text-brand"
          >
            {advanced ? 'Hide' : 'Show'} advanced options
          </button>
          {advanced && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="From year" id="fromYear">
                <input
                  id="fromYear"
                  type="number"
                  min={1800}
                  max={2100}
                  value={form.fromYear}
                  onChange={set('fromYear')}
                  className={inputClass}
                />
              </Field>
              <Field label="To year" id="toYear">
                <input
                  id="toYear"
                  type="number"
                  min={1800}
                  max={2100}
                  value={form.toYear}
                  onChange={set('toYear')}
                  className={inputClass}
                />
              </Field>
              <Field label="Population" id="population">
                <input
                  id="population"
                  value={form.population}
                  onChange={set('population')}
                  className={inputClass}
                />
              </Field>
              <Field label="Region or setting" id="region">
                <input
                  id="region"
                  value={form.region}
                  onChange={set('region')}
                  className={inputClass}
                />
              </Field>
              <Field label="Methodology of interest" id="methodology">
                <input
                  id="methodology"
                  value={form.methodology}
                  onChange={set('methodology')}
                  className={inputClass}
                />
              </Field>
              <Field
                label="Your own search queries (one per line)"
                id="queries"
                hint="If set, these replace the drafted plan."
              >
                <textarea
                  id="queries"
                  rows={3}
                  value={form.queries}
                  onChange={set('queries')}
                  className={inputClass}
                />
              </Field>
              <Field label="Inclusion criteria (one per line)" id="inclusion">
                <textarea
                  id="inclusion"
                  rows={3}
                  value={form.inclusion}
                  onChange={set('inclusion')}
                  className={inputClass}
                />
              </Field>
              <Field label="Exclusion criteria (one per line)" id="exclusion">
                <textarea
                  id="exclusion"
                  rows={3}
                  value={form.exclusion}
                  onChange={set('exclusion')}
                  className={inputClass}
                />
              </Field>
              <Field
                label="Seed papers by DOI (one per line)"
                id="dois"
                hint="Added to the project as papers you supplied."
              >
                <textarea
                  id="dois"
                  rows={3}
                  value={form.dois}
                  onChange={set('dois')}
                  className={inputClass}
                  placeholder="10.1234/abcd"
                />
              </Field>
            </div>
          )}
        </Card>
        <Card className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">Start with your papers</h2>
          <p className="text-sm text-muted">
            Optional for topic discovery. For a single paper or collection, add
            your evidence before starting. Files stay private.
          </p>
          <Field label="PDF papers" id="setup-pdfs">
            <input
              id="setup-pdfs"
              type="file"
              multiple
              accept=".pdf,application/pdf"
              className={inputClass}
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
          </Field>
          <div className="flex gap-3">
            <Select
              aria-label="Bibliography format"
              value={bibFormat}
              onChange={setBibFormat}
              className="max-w-32"
              options={[
                { value: 'bibtex', label: 'BibTeX' },
                { value: 'ris', label: 'RIS' },
              ]}
            />
            <input
              aria-label="Bibliography file"
              type="file"
              accept=".bib,.ris"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setBib(await file.text());
                  setBibFormat(file.name.endsWith('.ris') ? 'ris' : 'bibtex');
                }
              }}
            />
          </div>
          <textarea
            aria-label="Bibliography text"
            rows={3}
            value={bib}
            onChange={(e) => setBib(e.target.value)}
            placeholder="Or paste bibliography records…"
            className={inputClass}
          />
          {createdId && (
            <p className="text-sm text-muted">
              Your draft project is saved. Retry the import after correcting the
              input, or open its Research scope from Projects.
            </p>
          )}
        </Card>
        <ErrorState error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={() => submit(false)} loading={busy}>
            Create and review plan first
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Create and run
          </Button>
        </div>
      </form>
    </div>
  );
}
