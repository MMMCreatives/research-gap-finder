'use client';

import Link from '@/lib/nav/link';
import { PaperIntake } from '@/components/research/PaperIntake';
import { useEffect, useState } from 'react';
import { Play, Plus, Save, Sparkles, X } from 'lucide-react';
import { api, ApiError, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { useMe } from '@/components/app/AppShell';
import { runCeilings, planOf } from '@/lib/plans';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorState,
  Field,
  Notice,
  PageHeader,
  inputClass,
  Select,
} from '@/components/ui';

type Scope = {
  facets: string[];
  synonyms: string[];
  queries: string[];
  inclusion: string[];
  exclusion: string[];
  groups: ('papers' | 'medical' | 'preprints')[];
  fromYear?: number | null;
  toYear?: number | null;
  population?: string;
  region?: string;
  methodology?: string;
  constraints?: {
    time?: string;
    budget?: string;
    dataAccess?: string;
    skills?: string;
    ethics?: string;
  };
  plannedBy?: string;
  plannedAt?: string;
};
const GROUPS = [
  { id: 'papers', label: 'All disciplines (OpenAlex, Semantic Scholar, Crossref)' },
  { id: 'medical', label: 'Biomedical (PubMed, Europe PMC)' },
  { id: 'preprints', label: 'Preprints (arXiv, Europe PMC, OpenReview)' },
] as const;

function ListEditor({
  label,
  values,
  onChange,
  placeholder,
  max,
  disabled,
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  max: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (!v || values.includes(v) || values.length >= max) return;
    onChange([...values, v]);
    setDraft('');
  };
  const id = `list-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium">
        {label}{' '}
        <span className="font-normal text-muted">
          ({values.length}/{max})
        </span>
      </label>
      <ul className="mb-2 flex flex-wrap gap-1.5">
        {values.length === 0 && (
          <li className="text-[13px] text-muted">None yet.</li>
        )}
        {values.map((v) => (
          <li
            key={v}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-background px-2 py-1 text-[13px]"
          >
            <span>{v}</span>
            {!disabled && (
              <button
                type="button"
                onClick={() => onChange(values.filter((x) => x !== v))}
                className="grid size-6 place-items-center rounded hover:bg-soft"
                aria-label={`Remove ${v}`}
              >
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!disabled && (
        <div className="flex gap-2">
          <input
            id={id}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            placeholder={placeholder}
            className={inputClass}
            maxLength={250}
          />
          <Button
            type="button"
            size="sm"
            onClick={add}
            icon={<Plus className="size-4" />}
            disabled={values.length >= max}
          >
            Add
          </Button>
        </div>
      )}
    </div>
  );
}

export default function ScopePage() {
  const { data, reload } = useProject();
  const { me } = useMe();
  const { project } = data;
  const owner = data.access === 'owner';
  const [scope, setScope] = useState<Scope>(project.scope);
  const [meta, setMeta] = useState({
    objective: project.objective ?? '',
    discipline: project.discipline ?? '',
    depth: project.depth,
  });
  const [busy, setBusy] = useState<'' | 'plan' | 'save' | 'run'>('');
  const [error, setError] = useState<ApiError | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { data: matrix } = useApi<{
    columns: {
      key: string;
      label: string;
      instruction: string;
      builtin: boolean;
    }[];
  }>(`/api/projects/${project.id}/matrix?limit=1`);

  useEffect(() => {
    queueMicrotask(() => setScope(project.scope));
  }, [project.scope]);

  const ceilings = runCeilings(meta.depth, planOf(me?.user?.plan).id);
  const set = <K extends keyof Scope>(key: K, value: Scope[K]) =>
    setScope((s) => ({ ...s, [key]: value }));
  const year = (v: string) =>
    v ? Math.max(1800, Math.min(2100, Number(v) || 0)) : null;

  const save = async () => {
    await api(`/api/projects/${project.id}`, {
      method: 'PATCH',
      json: {
        objective: meta.objective || null,
        discipline: meta.discipline || null,
        depth: meta.depth,
        scope: {
          facets: scope.facets,
          synonyms: scope.synonyms,
          queries: scope.queries,
          inclusion: scope.inclusion,
          exclusion: scope.exclusion,
          groups: scope.groups.length ? scope.groups : ['papers'],
          fromYear: scope.fromYear ?? null,
          toYear: scope.toYear ?? null,
          population: scope.population ?? '',
          region: scope.region ?? '',
          methodology: scope.methodology ?? '',
          constraints: scope.constraints ?? {},
        },
      },
    });
  };
  const act = async (kind: 'plan' | 'save' | 'run') => {
    setBusy(kind);
    setError(null);
    setMessage(null);
    try {
      if (kind === 'plan') {
        const r = await api<{ plan: { plannedBy: string } }>(
          `/api/projects/${project.id}/plan`,
          { method: 'POST' },
        );
        setMessage(
          r.plan.plannedBy === 'ai'
            ? 'Plan drafted by AI from your topic. Review and edit it before running.'
            : 'AI is not configured, so a transparent rule-based plan was drafted. Edit it before running.',
        );
      } else {
        if (scope.queries.length === 0)
          throw new ApiError(
            400,
            'Add at least one search query, or draft a plan.',
          );
        await save();
        if (kind === 'run') {
          await api(`/api/projects/${project.id}/jobs`, {
            method: 'POST',
            json: { depth: meta.depth },
            idempotent: true,
          });
          setMessage(
            'Saved. Discovery started with your plan; progress shows at the top of each page.',
          );
        } else
          setMessage(
            'Scope saved. Your edited plan will be used as written on the next run.',
          );
      }
      reload();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      {owner && (
        <>
          <PaperIntake projectId={project.id} onDone={reload} />
        </>
      )}
      <PageHeader
        title="Research scope"
        subtitle={project.topic}
        eyebrow={
          scope.plannedBy && (
            <Badge tone="violet">
              Plan by{' '}
              {scope.plannedBy === 'ai'
                ? 'AI'
                : scope.plannedBy === 'user'
                  ? 'you'
                  : 'rules'}
            </Badge>
          )
        }
        actions={
          owner && (
            <>
              <Button
                onClick={() => act('plan')}
                loading={busy === 'plan'}
                icon={<Sparkles className="size-4" />}
              >
                Draft plan
              </Button>
              <Button
                onClick={() => act('save')}
                loading={busy === 'save'}
                icon={<Save className="size-4" />}
              >
                Save
              </Button>
              <Button
                variant="primary"
                onClick={() => act('run')}
                loading={busy === 'run'}
                icon={<Play className="size-4" />}
              >
                Save and run
              </Button>
            </>
          )
        }
      />
      <ErrorState error={error} />
      {message && (
        <div className="mb-4">
          <Notice>{message}</Notice>
        </div>
      )}
      {!owner && (
        <div className="mb-4">
          <Notice tone="warn">
            Read-only preview. Sign in to edit the scope.
          </Notice>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Search plan"
              subtitle="Queries run as plain keywords. Facets and synonyms guide screening and later query adaptation."
            />
            <div className="space-y-5 p-5">
              <ListEditor
                label="Search queries"
                values={scope.queries}
                onChange={(v) => set('queries', v)}
                placeholder="e.g. generative AI independent learning"
                max={40}
                disabled={!owner}
              />
              <ListEditor
                label="Facets"
                values={scope.facets}
                onChange={(v) => set('facets', v)}
                placeholder="Concept, e.g. learning autonomy"
                max={20}
                disabled={!owner}
              />
              <ListEditor
                label="Synonyms and alternative terms"
                values={scope.synonyms}
                onChange={(v) => set('synonyms', v)}
                placeholder="e.g. self-regulated learning"
                max={30}
                disabled={!owner}
              />
            </div>
          </Card>
          <Card>
            <CardHeader
              title="Eligibility"
              subtitle="Applied when screening titles and abstracts. Every decision records which criterion was used."
            />
            <div className="space-y-5 p-5">
              <ListEditor
                label="Inclusion criteria"
                values={scope.inclusion}
                onChange={(v) => set('inclusion', v)}
                placeholder="e.g. Empirical studies of university students"
                max={10}
                disabled={!owner}
              />
              <ListEditor
                label="Exclusion criteria"
                values={scope.exclusion}
                onChange={(v) => set('exclusion', v)}
                placeholder="e.g. Opinion pieces without data"
                max={10}
                disabled={!owner}
              />
            </div>
          </Card>
          <Card>
            <CardHeader title="Focus" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Objective" id="objective">
                <input
                  id="objective"
                  className={inputClass}
                  value={meta.objective}
                  onChange={(e) =>
                    setMeta({ ...meta, objective: e.target.value })
                  }
                  disabled={!owner}
                  maxLength={1000}
                />
              </Field>
              <Field label="Discipline" id="discipline">
                <input
                  id="discipline"
                  className={inputClass}
                  value={meta.discipline}
                  onChange={(e) =>
                    setMeta({ ...meta, discipline: e.target.value })
                  }
                  disabled={!owner}
                  maxLength={80}
                />
              </Field>
              <Field label="Population" id="population">
                <input
                  id="population"
                  className={inputClass}
                  value={scope.population ?? ''}
                  onChange={(e) => set('population', e.target.value)}
                  disabled={!owner}
                  maxLength={200}
                />
              </Field>
              <Field label="Region or setting" id="region">
                <input
                  id="region"
                  className={inputClass}
                  value={scope.region ?? ''}
                  onChange={(e) => set('region', e.target.value)}
                  disabled={!owner}
                  maxLength={200}
                />
              </Field>
              <Field label="Methodology" id="methodology">
                <input
                  id="methodology"
                  className={inputClass}
                  value={scope.methodology ?? ''}
                  onChange={(e) => set('methodology', e.target.value)}
                  disabled={!owner}
                  maxLength={200}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="From year" id="fromYear">
                  <input
                    id="fromYear"
                    type="number"
                    inputMode="numeric"
                    className={inputClass}
                    value={scope.fromYear ?? ''}
                    onChange={(e) => set('fromYear', year(e.target.value))}
                    disabled={!owner}
                  />
                </Field>
                <Field label="To year" id="toYear">
                  <input
                    id="toYear"
                    type="number"
                    inputMode="numeric"
                    className={inputClass}
                    value={scope.toYear ?? ''}
                    onChange={(e) => set('toYear', year(e.target.value))}
                    disabled={!owner}
                  />
                </Field>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Sources" />
            <fieldset className="space-y-2 p-5">
              <legend className="sr-only">Source groups</legend>
              {GROUPS.map((g) => (
                <label
                  key={g.id}
                  className="flex min-h-10 items-center gap-3 text-sm"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--brand)]"
                    checked={scope.groups.includes(g.id)}
                    disabled={!owner}
                    onChange={(e) =>
                      set(
                        'groups',
                        e.target.checked
                          ? [...scope.groups, g.id]
                          : scope.groups.filter((x) => x !== g.id),
                      )
                    }
                  />
                  {g.label}
                </label>
              ))}
              {scope.groups.length === 0 && (
                <p className="text-[12px] text-warn">
                  Select at least one source; All disciplines is used otherwise.
                </p>
              )}
            </fieldset>
          </Card>
          <Card>
            <CardHeader
              title="Depth and budget"
              subtitle="Ceilings for one run. Runs stop early when evidence is sufficient or sources fail."
            />
            <div className="space-y-4 p-5">
              <Field label="Depth" id="depth">
                <Select
                  id="depth"
                  value={meta.depth}
                  onChange={(v) => setMeta({ ...meta, depth: v })}
                  disabled={!owner}
                  options={[
                  { value: 'quick', label: 'Quick' },
                  { value: 'deep', label: 'Deep (hosted edition)', disabled: true },
                  { value: 'comprehensive', label: 'Comprehensive (hosted edition)', disabled: true },
                ]}
                />
              </Field>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                {(
                  [
                    ['Papers screened', ceilings.screened],
                    ['Papers analysed', ceilings.analyzed],
                    ['Discovery queries', ceilings.queries],
                    ['Gaps investigated', ceilings.candidates],
                    ['Challenge searches per gap', ceilings.validationSearches],
                    [
                      'Full text',
                      ceilings.fullText
                        ? `Up to ${ceilings.fullTextMax}`
                        : 'Abstracts only',
                    ],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-background p-2">
                    <dt className="text-[12px] text-muted">{k}</dt>
                    <dd className="font-semibold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-[12px] text-muted">
                Plan: {planOf(me?.user?.plan).name}. Deep and Comprehensive
                depend on your plan allowance.
              </p>
            </div>
          </Card>
          <Card>
            <CardHeader
              title="Extraction schema"
              action={
                <Link
                  href={`/app/project/${project.id}/matrix`}
                  className="text-sm font-semibold text-brand"
                >
                  Edit in matrix →
                </Link>
              }
            />
            <ul className="divide-y divide-line">
              {(matrix?.columns ?? []).map((c) => (
                <li key={c.key} className="px-5 py-2.5 text-sm">
                  <span className="font-medium">{c.label}</span>{' '}
                  {!c.builtin && <Badge tone="violet">Custom</Badge>}
                  <p className="text-[12px] text-muted">{c.instruction}</p>
                </li>
              ))}
              {!matrix && (
                <li className="px-5 py-3 text-sm text-muted">Loading…</li>
              )}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
