'use client';

import Link from '@/lib/nav/link';
import { useParams, useSearchParams } from '@/lib/nav';
import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Bell,
  Bookmark,
  BookmarkCheck,
  Download,
  FileText,
  GitCompare,
  Layers,
  Scissors,
  Sparkles,
  Undo2,
  Wand2,
  XCircle,
} from 'lucide-react';
import { api, ApiError, fmtDate, timeAgo, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { HostedBadge } from '@/components/Hosted';
import { JobProgress } from '@/components/research/JobProgress';
import { EvidenceRow, type EvidenceItem } from '@/components/research/Evidence';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  GradeBadge,
  Inspector,
  Loading,
  Modal,
  Notice,
  StatusBadge,
  Tabs,
  cx,
  inputClass,
} from '@/components/ui';
import {
  CONDITION_LABELS,
  GAP_TYPE_LABELS,
  ORIGIN_LABELS,
  RELATION_LABELS,
  STATUS_HELP,
  STATUS_LABELS,
  type EvidenceCondition,
  type EvidenceRelation,
  type GapType,
} from '@/lib/research/taxonomy';

type Tab = 'summary' | 'evidence' | 'validation' | 'development' | 'history';
type Detail = {
  gap: any;
  project: { id: string; title: string; topic: string };
  evidence: EvidenceItem[];
  validations: any[];
  versions: any[];
  searches: any[];
  monitor: {
    active: number;
    last_run_at: string | null;
    next_run_at: string | null;
    cadence_days: number;
  } | null;
  events: any[];
  jobs: any[];
  related: { id: string; code: string; title: string; status: string }[];
  parent: any;
  mergedInto: any;
  access: string;
  ai: boolean;
};

export default function GapPage() {
  const { gapId } = useParams<{ gapId: string }>();
  const search = useSearchParams();
  const { data: proj, reload: reloadProject } = useProject();
  const projectId = proj.project.id;
  const owner = proj.access === 'owner';
  const initial = (search.get('tab') as Tab) || 'summary';
  const [tab, setTab] = useState<Tab>(
    ['summary', 'evidence', 'validation', 'development', 'history'].includes(
      initial,
    )
      ? initial
      : 'summary',
  );
  const { data, error, loading, reload } = useApi<Detail>(
    `/api/projects/${projectId}/gaps/${gapId}`,
  );
  const [jobId, setJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<
    null | 'refine' | 'reject' | 'close' | 'split'
  >(null);
  const [paperId, setPaperId] = useState<string | null>(null);

  const act = async (
    action: string,
    extra: Record<string, unknown> = {},
    idempotent = false,
  ) => {
    setBusy(action);
    setActionError(null);
    try {
      const r = await api<{ job?: { id: string } }>(
        `/api/projects/${projectId}/gaps/${gapId}`,
        { method: 'POST', json: { action, ...extra }, idempotent },
      );
      if (r.job) setJobId(r.job.id);
      await reload();
      reloadProject();
      return true;
    } catch (e) {
      setActionError(e as ApiError);
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  const { gap, evidence, validations } = data;
  const closed =
    gap.status === 'rejected' || gap.status === 'addressed' || gap.merged_into;
  const counts = (r: EvidenceRelation) =>
    evidence.filter((e) => e.relation === r).length;
  const failedSearches = validations.reduce((s, v) => s + v.failed, 0);

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[12px]">
          {gap.code}
        </span>
        <span className="text-[12px] text-muted">
          version {gap.version} · updated {timeAgo(gap.updated_at)}
        </span>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <h1 className="text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
            {gap.title}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={gap.status} />
            {gap.types.map((t: GapType) => (
              <Badge key={t} tone="violet">
                {GAP_TYPE_LABELS[t]}
              </Badge>
            ))}
            <GradeBadge grade={gap.grade} />
            <Badge>
              {ORIGIN_LABELS[gap.origin as keyof typeof ORIGIN_LABELS]}
            </Badge>
            {gap.ongoing && <Badge tone="warn">Ongoing research flagged</Badge>}
            {gap.monitored && (
              <Badge tone="blue">
                <Bell className="size-3" aria-hidden />
                Monitored
              </Badge>
            )}
          </div>
        </div>
        {owner && (
          <div className="flex flex-wrap gap-2">
            {!closed && (
              <Button
                variant="primary"
                icon={<Sparkles className="size-4" />}
                loading={busy === 'challenge'}
                onClick={() => act('challenge', {}, true)}
              >
                Challenge
              </Button>
            )}
            <Button
              icon={<Wand2 className="size-4" />}
              onClick={() => setModal('refine')}
            >
              Refine
            </Button>
            <Button
              icon={
                gap.saved ? (
                  <BookmarkCheck className="size-4" />
                ) : (
                  <Bookmark className="size-4" />
                )
              }
              loading={busy === 'save' || busy === 'unsave'}
              onClick={() => act(gap.saved ? 'unsave' : 'save')}
            >
              {gap.saved ? 'Saved' : 'Save'}
            </Button>
            <Button icon={<GitCompare className="size-4" />} disabled title="Comparison is part of the hosted edition">
              Compare
            </Button>
            <Button icon={<Bell className="size-4" />} disabled title="Monitoring is part of the hosted edition">
              Monitor
            </Button>
            <HostedBadge className="self-center" />
          </div>
        )}
      </div>
      {gap.mergedInto && (
        <div className="mt-4">
          <Notice tone="closed">
            Merged into{' '}
            <Link
              className="font-semibold text-brand"
              href={`/app/project/${projectId}/gaps/${gap.mergedInto.id}`}
            >
              {gap.mergedInto.code}: {gap.mergedInto.title}
            </Link>
            .
          </Notice>
        </div>
      )}
      <div className="mt-4 space-y-3">
        <ErrorState error={actionError} />
        {jobId && (
          <JobProgress
            jobId={jobId}
            onDone={() => {
              void reload();
              reloadProject();
            }}
          />
        )}
      </div>

      <div className="mt-5">
        <Tabs
          label="Gap sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'summary', label: 'Summary' },
            { id: 'evidence', label: `Evidence (${evidence.length})` },
            { id: 'validation', label: `Validation (${validations.length})` },
            { id: 'development', label: 'Development' },
            { id: 'history', label: 'History' },
          ]}
        />
      </div>

      <div className="mt-6">
        {tab === 'summary' && (
          <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
            <div className="space-y-6">
              <Card>
                <CardHeader title="Research gap summary" />
                <dl className="divide-y divide-line">
                  {(
                    [
                      ['Statement', gap.statement],
                      ['What is known', gap.known],
                      ['What remains unresolved', gap.unresolved],
                      ['Why this matters', gap.why_matters],
                      ['What it prevents us from knowing', gap.blocks],
                      ['Scope', gap.scope],
                      ['Evidence boundaries', gap.boundaries],
                    ] as [string, string | null][]
                  ).map(([label, value]) => (
                    <div
                      key={label}
                      className="grid gap-1 px-5 py-3 sm:grid-cols-[200px_1fr]"
                    >
                      <dt className="text-sm font-semibold">{label}</dt>
                      <dd className={cx('text-sm', !value && 'text-muted')}>
                        {value ||
                          'Not described yet. The engine only fills this from the cited evidence; you can add it with Refine.'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
              <div className="grid gap-3 sm:grid-cols-4">
                {(
                  [
                    'supporting',
                    'related',
                    'opposing',
                    'addressing',
                  ] as EvidenceRelation[]
                ).map((r) => (
                  <button
                    key={r}
                    onClick={() => setTab('evidence')}
                    className="rounded-xl border border-line bg-surface p-4 text-left hover:border-line-strong hover:shadow-[0_4px_16px_rgba(0,0,0,0.06)] transition-[border-color,box-shadow]"
                  >
                    <p className="text-[13px] text-muted">
                      {r === 'opposing'
                        ? 'Counter-evidence'
                        : RELATION_LABELS[r]}
                    </p>
                    <p className="text-2xl font-semibold tabular-nums">
                      {counts(r)}
                    </p>
                  </button>
                ))}
              </div>
              {gap.notes && (
                <Card>
                  <CardHeader title="Your notes" />
                  <p className="whitespace-pre-wrap p-5 text-sm">{gap.notes}</p>
                </Card>
              )}
            </div>
            <div className="space-y-6">
              <Card>
                <CardHeader title="Gap status & details" />
                <dl className="space-y-2 p-5 text-sm">
                  <Row label="Status">
                    <StatusBadge status={gap.status} />
                  </Row>
                  <p className="text-[12px] text-muted">
                    {STATUS_HELP[gap.status as keyof typeof STATUS_HELP]}
                  </p>
                  {gap.status_reason && (
                    <p className="text-[13px]">{gap.status_reason}</p>
                  )}
                  <Row label="Decided by">
                    {gap.decided_by === 'user' ? 'You' : 'Engine'}
                  </Row>
                  <Row label="Origin">
                    {ORIGIN_LABELS[gap.origin as keyof typeof ORIGIN_LABELS]}
                  </Row>
                  <Row label="Evidence grade">
                    <GradeBadge grade={gap.grade} />
                  </Row>
                  <Row label="Last validated">
                    {gap.last_validated_at
                      ? fmtDate(gap.last_validated_at)
                      : 'Not challenged yet'}
                  </Row>
                  <Row label="Failed searches">{failedSearches}</Row>
                  <Row label="Discovered">{fmtDate(gap.created_at)}</Row>
                </dl>
              </Card>
              <Card>
                <CardHeader title="Gap classification" />
                <div className="space-y-3 p-5 text-sm">
                  <div>
                    <p className="text-[13px] text-muted">Types</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {gap.types.map((t: GapType) => (
                        <Badge key={t} tone="violet">
                          {GAP_TYPE_LABELS[t]}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="text-[13px] text-muted">
                      Evidence conditions
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {gap.conditions.length ? (
                        gap.conditions.map((c: EvidenceCondition) => (
                          <Badge key={c}>{CONDITION_LABELS[c]}</Badge>
                        ))
                      ) : (
                        <span className="text-muted">None recorded</span>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
              <Card>
                <CardHeader title="Next actions" />
                <ul className="space-y-2 p-5 text-sm">
                  {!validations.length && (
                    <li>
                      Challenge this gap to search for work that already answers
                      it.
                    </li>
                  )}
                  {gap.status === 'partially_addressed' && (
                    <li>
                      Narrow the gap to the part the covering work leaves open.
                    </li>
                  )}
                  {gap.status === 'provisional' && (
                    <li>
                      Read the challenge results; failed or unjudged searches
                      leave it uncertain.
                    </li>
                  )}
                  <li>
                    Read the supporting passages in their papers before citing
                    them.
                  </li>
                </ul>
              </Card>
              <Card>
                <CardHeader title="Export" />
                <div className="flex flex-wrap gap-2 p-5">
                  <DL
                    href={`/api/projects/${projectId}/export?type=gap_md&gapId=${gap.id}`}
                  >
                    Markdown
                  </DL>
                  <DL
                    href={`/api/projects/${projectId}/export?type=bibtex&gapId=${gap.id}`}
                  >
                    BibTeX
                  </DL>
                  <DL
                    href={`/api/projects/${projectId}/export?type=ris&gapId=${gap.id}`}
                  >
                    RIS
                  </DL>
                </div>
              </Card>
              {owner && (
                <Card>
                  <CardHeader title="More actions" />
                  <div className="flex flex-wrap gap-2 p-5">
                    <Button
                      size="sm"
                      icon={<Scissors className="size-4" />}
                      onClick={() => setModal('split')}
                    >
                      Split
                    </Button>
                    <Button size="sm" disabled title="Sensitivity searches are part of the hosted edition">
                      Sensitivity searches
                    </Button>
                    <HostedBadge className="self-center" />
                    {closed ? (
                      <Button
                        size="sm"
                        icon={<Undo2 className="size-4" />}
                        loading={busy === 'restore'}
                        onClick={() => act('restore')}
                      >
                        Restore
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="danger"
                          icon={<XCircle className="size-4" />}
                          onClick={() => setModal('reject')}
                        >
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          icon={<Layers className="size-4" />}
                          onClick={() => setModal('close')}
                        >
                          Close as addressed
                        </Button>
                      </>
                    )}
                  </div>
                </Card>
              )}
            </div>
          </div>
        )}

        {tab === 'evidence' && (
          <div className="space-y-6">
            {evidence.length === 0 && (
              <Card>
                <EmptyState
                  icon={<FileText className="size-5" />}
                  title="No evidence linked yet"
                >
                  Challenge the gap to search for supporting, related and
                  addressing work.
                </EmptyState>
              </Card>
            )}
            {(
              [
                'supporting',
                'opposing',
                'addressing',
                'related',
              ] as EvidenceRelation[]
            ).map((r) => {
              const items = evidence.filter((e) => e.relation === r);
              if (!items.length) return null;
              return (
                <section key={r} aria-labelledby={`ev-${r}`}>
                  <h2
                    id={`ev-${r}`}
                    className="mb-2 text-base font-semibold"
                  >
                    {r === 'opposing' ? 'Counter-evidence' : RELATION_LABELS[r]}{' '}
                    ({items.length})
                  </h2>
                  <ul className="space-y-2">
                    {items.map((e) => (
                      <EvidenceRow key={e.id} item={e} onOpen={setPaperId} />
                    ))}
                  </ul>
                </section>
              );
            })}
            <p className="text-[12px] text-muted">
              Quotes are verified word for word against the paper text. Items
              marked &quot;Not quoted&quot; were found by a search but not
              judged; read them before relying on them.
            </p>
          </div>
        )}

        {tab === 'validation' && (
          <div className="space-y-4">
            <Notice tone="warn">
              Failed searches and unjudged results do not count as validation. A
              &quot;supported&quot; status means only that independent searches
              in the listed sources found no addressing work on the date shown.
            </Notice>
            {validations.length === 0 && (
              <Card>
                <EmptyState
                  icon={<Sparkles className="size-5" />}
                  title="Not challenged yet"
                  action={
                    owner && !closed ? (
                      <Button
                        variant="primary"
                        loading={busy === 'challenge'}
                        onClick={() => act('challenge', {}, true)}
                      >
                        Challenge this gap
                      </Button>
                    ) : undefined
                  }
                >
                  A challenge runs independent searches for work that would
                  address or contradict this gap.
                </EmptyState>
              </Card>
            )}
            {[...validations].reverse().map((v) => (
              <Card key={v.id}>
                <CardHeader
                  title={`Round ${v.round} · ${fmtDate(v.created_at)}`}
                  subtitle={`${v.kind} · judged by ${v.judged_by === 'ai' ? 'AI with verified quotes' : 'no judge'}`}
                  action={
                    <Badge
                      tone={
                        v.verdict === 'open'
                          ? 'blue'
                          : v.verdict === 'addressed'
                            ? 'closed'
                            : v.verdict === 'partly_addressed'
                              ? 'violet'
                              : 'warn'
                      }
                    >
                      {String(v.verdict ?? 'n/a').replace('_', ' ')}
                    </Badge>
                  }
                />
                <div className="space-y-3 p-5 text-sm">
                  <p>{v.reasoning}</p>
                  <p className="text-muted">
                    Status{' '}
                    {STATUS_LABELS[
                      v.status_before as keyof typeof STATUS_LABELS
                    ] ?? v.status_before}{' '}
                    →{' '}
                    {STATUS_LABELS[
                      v.status_after as keyof typeof STATUS_LABELS
                    ] ?? v.status_after}
                    . {v.results} distinct results, {v.failed} failed provider
                    searches, {v.fulltext_read} read in full text. Stopping
                    reason: {v.stopping_reason ?? 'n/a'}.
                  </p>
                  <div className="overflow-x-auto rounded-lg border border-line">
                    <table className="w-full min-w-[560px] text-[13px]">
                      <thead>
                        <tr className="bg-background text-left text-muted">
                          <th scope="col" className="px-3 py-2">
                            Query
                          </th>
                          <th scope="col" className="px-3 py-2">
                            Source
                          </th>
                          <th scope="col" className="px-3 py-2 text-right">
                            Found
                          </th>
                          <th scope="col" className="px-3 py-2">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {v.queries.map((q: any, i: number) => (
                          <tr key={i} className="border-t border-line">
                            <td className="px-3 py-2">{q.query}</td>
                            <td className="px-3 py-2">{q.provider}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {q.found}
                            </td>
                            <td
                              className={cx(
                                'px-3 py-2',
                                q.status === 'failed' && 'text-danger',
                              )}
                            >
                              {q.status === 'failed' ? (
                                <span className="inline-flex items-center gap-1">
                                  <AlertTriangle
                                    className="size-3.5"
                                    aria-hidden
                                  />
                                  Failed{q.error ? `: ${q.error}` : ''}
                                </span>
                              ) : (
                                'Completed'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </Card>
            ))}
            {data.searches.length > 0 && (
              <details className="rounded-xl border border-line bg-surface p-4 text-sm">
                <summary className="cursor-pointer font-semibold">
                  All searches recorded for this gap ({data.searches.length})
                </summary>
                <ul className="mt-2 space-y-1 text-[13px] text-muted">
                  {data.searches.map((s) => (
                    <li key={s.id}>
                      {fmtDate(s.created_at)} · {s.purpose} · {s.provider} · “
                      {s.query}” ·{' '}
                      {s.status === 'ok'
                        ? `${s.found} found`
                        : `failed: ${s.error ?? ''}`}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {tab === 'development' && (
          <HostedFeature title="Develop this gap into a study">
            Research questions, candidate designs, feasibility for your time, data and skills, and a
            ranked shortlist are part of the hosted edition.
          </HostedFeature>
        )}

        {tab === 'history' && (
          <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
            <Card>
              <CardHeader
                title="Version history"
                subtitle="Every change is an immutable snapshot"
              />
              <ol className="divide-y divide-line">
                {data.versions.map((v) => (
                  <li
                    key={v.version}
                    className="grid gap-1 px-5 py-3 text-sm sm:grid-cols-[90px_1fr_auto]"
                  >
                    <span className="font-mono text-[12px] text-muted">
                      v{v.version}
                    </span>
                    <span>
                      <span className="font-medium">{v.change}</span>
                      <span className="block text-[12px] text-muted">
                        {v.title}
                      </span>
                    </span>
                    <span className="text-[12px] text-muted sm:text-right">
                      {v.actor === 'user' ? 'You' : 'Engine'} ·{' '}
                      {fmtDate(v.created_at)}
                      <br />
                      {v.status
                        ? STATUS_LABELS[v.status as keyof typeof STATUS_LABELS]
                        : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
            <div className="space-y-6">
              <Card>
                <CardHeader title="Genealogy" />
                <ul className="space-y-2 p-5 text-sm">
                  {data.parent && (
                    <li>
                      Split from{' '}
                      <Link
                        className="text-brand"
                        href={`/app/project/${projectId}/gaps/${data.parent.id}`}
                      >
                        {data.parent.code}
                      </Link>
                    </li>
                  )}
                  {data.related.map((r) => (
                    <li key={r.id}>
                      <Link
                        className="text-brand"
                        href={`/app/project/${projectId}/gaps/${r.id}`}
                      >
                        {r.code}
                      </Link>{' '}
                      {r.title}{' '}
                      <span className="text-muted">
                        ({STATUS_LABELS[r.status as keyof typeof STATUS_LABELS]}
                        )
                      </span>
                    </li>
                  ))}
                  {!data.parent && !data.related.length && (
                    <li className="text-muted">No split or merged gaps.</li>
                  )}
                </ul>
              </Card>
              <HostedFeature title="Monitoring">
                Weekly checks for new literature, corrections and retractions of the evidence are part
                of the hosted edition.
              </HostedFeature>
            </div>
          </div>
        )}
      </div>

      {modal === 'refine' && (
        <RefineModal
          gap={gap}
          projectId={projectId}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            void reload();
          }}
        />
      )}
      {(modal === 'reject' || modal === 'close') && (
        <ReasonModal
          title={modal === 'reject' ? 'Reject this gap' : 'Close as addressed'}
          label={
            modal === 'reject'
              ? 'Why reject it? (kept in history)'
              : 'Which work addresses it?'
          }
          onClose={() => setModal(null)}
          onSubmit={async (reason) => {
            if (await act(modal, { reason })) setModal(null);
          }}
        />
      )}
      {modal === 'split' && (
        <SplitModal
          gap={gap}
          projectId={projectId}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            void reload();
            reloadProject();
          }}
        />
      )}
      <PaperInspector
        projectId={projectId}
        paperId={paperId}
        onClose={() => setPaperId(null)}
      />
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
function DL({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] font-semibold hover:border-line-strong hover:bg-hover"
    >
      <Download className="size-3.5" aria-hidden />
      {children}
    </a>
  );
}

function HostedFeature({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} action={<HostedBadge />} />
      <p className="p-5 text-sm text-muted">{children}</p>
    </Card>
  );
}

function RefineModal({
  gap,
  projectId,
  onClose,
  onDone,
}: {
  gap: any;
  projectId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    title: gap.title,
    statement: gap.statement,
    unresolved: gap.unresolved ?? '',
    scope: gap.scope ?? '',
    reason: '',
  });
  const [types, setTypes] = useState<GapType[]>(gap.types);
  const [conditions, setConditions] = useState<EvidenceCondition[]>(
    gap.conditions,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const json: Record<string, unknown> = {
      types,
      conditions,
      reason: f.reason || undefined,
    };
    if (f.title !== gap.title) json.title = f.title;
    if (f.statement !== gap.statement) json.statement = f.statement;
    if (f.unresolved !== (gap.unresolved ?? ''))
      json.unresolved = f.unresolved || null;
    if (f.scope !== (gap.scope ?? '')) json.scope = f.scope || null;
    try {
      await api(`/api/projects/${projectId}/gaps/${gap.id}`, {
        method: 'PATCH',
        json,
      });
      onDone();
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  };
  const toggle = <T,>(list: T[], set: (v: T[]) => void, v: T) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Modal open onClose={onClose} title="Refine gap" wide>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">
          Change population, method or context by editing the statement or
          scope. Substantive edits return the gap to candidate until you
          challenge it again. The previous version is kept.
        </p>
        <Field label="Title" id="r-t">
          <input
            id="r-t"
            required
            minLength={5}
            maxLength={200}
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Statement" id="r-s">
          <textarea
            id="r-s"
            required
            minLength={10}
            rows={3}
            value={f.statement}
            onChange={(e) => setF({ ...f, statement: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="What remains unresolved" id="r-u">
          <textarea
            id="r-u"
            rows={2}
            value={f.unresolved}
            onChange={(e) => setF({ ...f, unresolved: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Scope (population, setting, method)" id="r-sc">
          <input
            id="r-sc"
            maxLength={600}
            value={f.scope}
            onChange={(e) => setF({ ...f, scope: e.target.value })}
            className={inputClass}
          />
        </Field>
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium">Types</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(GAP_TYPE_LABELS) as GapType[]).map((t) => (
              <label
                key={t}
                className="flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2 text-[13px]"
              >
                <input
                  type="checkbox"
                  checked={types.includes(t)}
                  onChange={() => toggle(types, setTypes, t)}
                />
                {GAP_TYPE_LABELS[t]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium">
            Evidence conditions
          </legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(CONDITION_LABELS) as EvidenceCondition[]).map((c) => (
              <label
                key={c}
                className="flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2 text-[13px]"
              >
                <input
                  type="checkbox"
                  checked={conditions.includes(c)}
                  onChange={() => toggle(conditions, setConditions, c)}
                />
                {CONDITION_LABELS[c]}
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          label="Reason for the change (optional, kept in history)"
          id="r-r"
        >
          <input
            id="r-r"
            maxLength={300}
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
            className={inputClass}
          />
        </Field>
        <ErrorState error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={!types.length || types.length > 5}
          >
            Save changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ReasonModal({
  title,
  label,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onSubmit(reason);
          setBusy(false);
        }}
        className="space-y-4"
      >
        <Field label={label} id="reason">
          <textarea
            id="reason"
            required
            minLength={3}
            maxLength={300}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={inputClass}
          />
        </Field>
        <p className="text-[12px] text-muted">
          You can restore it later; the reason and evidence are kept.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Confirm
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SplitModal({
  gap,
  projectId,
  onClose,
  onDone,
}: {
  gap: any;
  projectId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [parts, setParts] = useState([
    { title: '', statement: '' },
    { title: '', statement: '' },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/gaps/${gap.id}`, {
        method: 'POST',
        json: { action: 'split', parts },
      });
      onDone();
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`Split ${gap.code}`} wide>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">
          Each part becomes its own gap and inherits the supporting evidence.
          The original is kept as rejected with a link to its parts.
        </p>
        {parts.map((p, i) => (
          <fieldset
            key={i}
            className="space-y-2 rounded-lg border border-line p-3"
          >
            <legend className="px-1 text-[13px] font-medium">
              Part {i + 1}
            </legend>
            <Field label="Title" id={`sp-t-${i}`}>
              <input
                id={`sp-t-${i}`}
                required
                minLength={5}
                maxLength={200}
                value={p.title}
                onChange={(e) =>
                  setParts(
                    parts.map((x, j) =>
                      j === i ? { ...x, title: e.target.value } : x,
                    ),
                  )
                }
                className={inputClass}
              />
            </Field>
            <Field label="Statement" id={`sp-s-${i}`}>
              <textarea
                id={`sp-s-${i}`}
                required
                minLength={10}
                rows={2}
                value={p.statement}
                onChange={(e) =>
                  setParts(
                    parts.map((x, j) =>
                      j === i ? { ...x, statement: e.target.value } : x,
                    ),
                  )
                }
                className={inputClass}
              />
            </Field>
          </fieldset>
        ))}
        <ErrorState error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Split
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PaperInspector({
  projectId,
  paperId,
  onClose,
}: {
  projectId: string;
  paperId: string | null;
  onClose: () => void;
}) {
  const { data, error, loading } = useApi<any>(
    paperId ? `/api/projects/${projectId}/papers/${paperId}` : null,
  );
  return (
    <Inspector
      open={Boolean(paperId)}
      onClose={onClose}
      title="Source inspection"
    >
      {error ? (
        <ErrorState error={error} />
      ) : loading || !data ? (
        <Loading />
      ) : (
        <div className="space-y-4 text-sm">
          <div>
            <p className="font-mono text-[12px] text-muted">{data.paper.ref}</p>
            <p className="font-semibold">{data.paper.title}</p>
            <p className="text-muted">
              {data.paper.authors
                .map((a: { name: string }) => a.name)
                .join(', ')}{' '}
              ({data.paper.year ?? 'n.d.'})
              {data.paper.venue ? ` · ${data.paper.venue}` : ''}
            </p>
            {data.paper.url && (
              <a
                href={data.paper.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand"
              >
                Open source page
              </a>
            )}
            {data.paper.is_retracted && (
              <p className="mt-1">
                <Badge tone="danger">Retracted</Badge>
              </p>
            )}
          </div>
          <div>
            <p className="font-semibold">
              {data.fullText ? 'Full text (open access)' : 'Abstract'}
            </p>
            {data.fullText ? (
              data.fullText
                .slice(0, 6)
                .map((s: { heading: string; paragraphs: string[] }) => (
                  <div key={s.heading} className="mt-2">
                    <p className="text-[13px] font-medium">{s.heading}</p>
                    <p className="mt-1 line-clamp-6 text-muted">
                      {s.paragraphs.join(' ')}
                    </p>
                  </div>
                ))
            ) : (
              <p className="mt-1 whitespace-pre-wrap text-muted">
                {data.paper.abstract ||
                  'No abstract available from the sources searched.'}
              </p>
            )}
          </div>
          {data.cells.length > 0 && (
            <div>
              <p className="font-semibold">Extracted fields</p>
              <dl className="mt-1 space-y-2">
                {data.columns.map((c: { key: string; label: string }) => {
                  const cell = data.cells.find(
                    (x: any) => x.column_key === c.key,
                  );
                  if (!cell) return null;
                  return (
                    <div key={c.key}>
                      <dt className="text-[13px] font-medium">{c.label}</dt>
                      <dd className="text-muted">
                        {cell.value ??
                          (cell.status === 'not_reported'
                            ? 'Not reported'
                            : cell.status.replace('_', ' '))}
                        {cell.quote && (
                          <span className="mt-0.5 block border-l-2 border-brand/40 pl-2 text-[13px]">
                            “{cell.quote}”
                          </span>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          )}
        </div>
      )}
    </Inspector>
  );
}
