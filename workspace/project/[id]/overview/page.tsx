'use client';

import Link from '@/lib/nav/link';
import { useState } from 'react';
import {
  FileSearch,
  Layers,
  Play,
  ShieldCheck,
  Target,
} from 'lucide-react';
import { api, ApiError, timeAgo, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { ACTIVE, JobProgress } from '@/components/research/JobProgress';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  GradeBadge,
  Notice,
  PageHeader,
  Stat,
  StatusBadge,
  Select,
} from '@/components/ui';

const MODE_LABEL: Record<string, string> = {
  discover: 'Gap discovery',
  validate: 'Gap validation',
  novelty: 'Novelty check',
  contradiction: 'Contradiction finder',
  methodology: 'Methodology gaps',
  topic: 'Feasible topics',
};

export default function Overview() {
  const { data, reload } = useProject();
  const { project, counts, lastJob, topGaps } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [depth, setDepth] = useState(project.depth);
  const { data: landscape } = useApi<{
    years: { year: number | null; n: number }[];
    sources: { provider: string; n: number; failed: number }[];
  }>(`/api/projects/${project.id}/landscape`);
  const owner = data.access === 'owner';
  const running = ACTIVE(lastJob?.status);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${project.id}/jobs`, {
        method: 'POST',
        json: { depth },
        idempotent: true,
      });
      reload();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  const failedSources = landscape?.sources.filter((s) => s.failed > 0) ?? [];
  const years = (landscape?.years ?? []).filter((y) => y.year);
  const maxYear = Math.max(1, ...years.map((y) => y.n));

  return (
    <>
      <PageHeader
        title="Project overview"
        subtitle={project.topic}
        eyebrow={
          <div className="flex flex-wrap gap-2">
            <Badge tone="violet">
              {MODE_LABEL[project.mode] ?? project.mode}
            </Badge>
            <Badge>{project.depth}</Badge>
            {project.discipline && <Badge>{project.discipline}</Badge>}
          </div>
        }
        actions={
          owner && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="depth">
                Depth
              </label>
              <Select
                id="depth"
                value={depth}
                onChange={setDepth}
                prefix="Depth"
                className="w-auto min-w-44"
                disabled={running}
                options={[
                  { value: 'quick', label: 'Quick' },
                  { value: 'deep', label: 'Deep (hosted edition)', disabled: true },
                  { value: 'comprehensive', label: 'Comprehensive (hosted edition)', disabled: true },
                ]}
              />
              <Button
                variant="primary"
                icon={<Play className="size-4" />}
                onClick={run}
                loading={busy}
                disabled={running}
              >
                {lastJob ? 'Run again' : 'Run discovery'}
              </Button>
            </div>
          )
        }
      />
      <ErrorState error={error} />
      {!data.ai && (
        <div className="mb-4">
          <Notice tone="warn" title="Rule-only mode">
            AI is not configured on this server, so screening is rule-based,
            only literal author statements are extracted and challenge results
            are not judged. Set LLM_API_KEY (or LLM_BASE_URL for a local model) to enable the full pipeline.
          </Notice>
        </div>
      )}
      {lastJob && (
        <div className="mb-6">
          <JobProgress jobId={lastJob.id} onDone={reload} canRetry={owner} />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Papers discovered"
          value={counts.papers}
          icon={<FileSearch className="size-5" />}
        />
        <Stat
          label="Papers included"
          value={counts.included}
          icon={<Layers className="size-5" />}
          hint={`${counts.fulltext} read in full text`}
        />
        <Stat
          label="Open gap candidates"
          value={counts.openGaps}
          icon={<Target className="size-5" />}
          hint={`${counts.closedGaps} closed or rejected`}
        />
        <Stat
          label="Supported in searched corpus"
          value={counts.supportedGaps}
          icon={<ShieldCheck className="size-5" />}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Top gap candidates"
            action={
              <Link
                href={`/app/project/${project.id}/gaps`}
                className="text-[13px] font-medium text-muted hover:text-foreground"
              >
                All gaps →
              </Link>
            }
          />
          {topGaps.length === 0 ? (
            <EmptyState
              icon={<Target className="size-5" />}
              title={
                running
                  ? 'Gaps appear as the run progresses'
                  : 'No gap candidates yet'
              }
            >
              {running
                ? 'Detection runs after extraction.'
                : 'Run discovery, or add your own gap from the Research gaps page.'}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {topGaps.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/app/project/${project.id}/gaps/${g.id}`}
                    className="group block px-5 py-3 transition-colors hover:bg-[#fafafa]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[12px] text-muted">
                        {g.code}
                      </span>
                      <StatusBadge status={g.status} />
                      <GradeBadge grade={g.grade} />
                    </div>
                    <p className="mt-1 font-medium group-hover:underline">
                      {g.title}
                    </p>
                    <p className="text-[12px] text-muted">
                      {g.evidenceCounts.supporting} supporting ·{' '}
                      {g.evidenceCounts.related} related ·{' '}
                      {g.evidenceCounts.addressing} addressing · updated{' '}
                      {timeAgo(g.updated_at)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Research activity"
              subtitle="Included papers by publication year"
            />
            <div className="p-5">
              {years.length === 0 ? (
                <p className="text-sm text-muted">No included papers yet.</p>
              ) : (
                <ul
                  className="space-y-1.5"
                  aria-label="Included papers per year"
                >
                  {years.slice(-10).map((y) => (
                    <li
                      key={y.year}
                      className="grid grid-cols-[3rem_1fr_2rem] items-center gap-2 text-[13px]"
                    >
                      <span className="tabular-nums text-muted">{y.year}</span>
                      <span className="h-2 rounded-full bg-hover">
                        <span
                          className="block h-full rounded-full bg-brand/80"
                          style={{ width: `${(y.n / maxYear) * 100}%` }}
                        />
                      </span>
                      <span className="text-right tabular-nums">{y.n}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[12px] text-muted">
                Counts reflect this project&apos;s searches, not publication
                volume in the field.
              </p>
            </div>
          </Card>
          <Card>
            <CardHeader title="Evidence limitations" />
            <ul className="space-y-2 p-5 text-sm">
              <li>
                {counts.included - counts.fulltext} of {counts.included}{' '}
                included papers were read as abstracts only.
              </li>
              {failedSources.length > 0 ? (
                failedSources.map((s) => (
                  <li key={s.provider} className="text-warn">
                    {s.provider}: {s.failed} of {s.n} searches failed. Coverage
                    from this source is incomplete.
                  </li>
                ))
              ) : (
                <li>No source failures recorded.</li>
              )}
              <li>
                Not finding work in these searches does not show that none
                exists.
              </li>
            </ul>
          </Card>
          <Card>
            <CardHeader title="Next actions" />
            <ul className="space-y-2 p-5 text-sm">
              <li>
                <Link
                  className="text-brand"
                  href={`/app/project/${project.id}/discovery`}
                >
                  Review the screening queue
                </Link>{' '}
                and override any decisions you disagree with.
              </li>
              <li>
                <Link
                  className="text-brand"
                  href={`/app/project/${project.id}/matrix`}
                >
                  Check extracted fields
                </Link>{' '}
                against the source passages.
              </li>
              <li>
                <Link
                  className="text-brand"
                  href={`/app/project/${project.id}/gaps`}
                >
                  Challenge or refine
                </Link>{' '}
                the gaps you want to keep.
              </li>
              <li>
                <Link
                  className="text-brand"
                  href={`/app/project/${project.id}/gaps`}
                >
                  Export the gaps
                </Link>{' '}
                and the evidence matrix as CSV, Markdown, BibTeX or RIS.
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
