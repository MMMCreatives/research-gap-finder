'use client';

import Link from '@/lib/nav/link';
import { useParams } from '@/lib/nav';
import { useEffect, useState } from 'react';
import { ExternalLink, FileDown, Save } from 'lucide-react';
import { api, ApiError, fmtDate, timeAgo, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { HostedBadge } from '@/components/Hosted';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Loading,
  Notice,
  PageHeader,
  inputClass,
} from '@/components/ui';
import {
  RELATION_LABELS,
  type EvidenceRelation,
} from '@/lib/research/taxonomy';
import {
  STUDY_TYPE_LABELS,
  type StudyType,
} from '@/lib/research/sources/types';

type Detail = {
  uploads: { id: string; filename: string }[];
  related: { id: string; ref: string; title: string; year: number | null }[];
  paper: {
    id: string;
    ref: string;
    title: string;
    authors: { name: string }[];
    year: number | null;
    venue: string | null;
    doi: string | null;
    pmid: string | null;
    pmcid: string | null;
    arxiv_id: string | null;
    url: string | null;
    oa_url: string | null;
    abstract: string | null;
    study_type: string | null;
    is_preprint: boolean;
    is_retracted: boolean;
    cited_by: number | null;
    providers: string[];
    found_by: {
      search_id: string;
      query: string;
      provider: string;
      purpose: string;
      at: string;
    }[];
    screening: string;
    screen_reason: string | null;
    screen_actor: string | null;
    fulltext_status: string;
    notes: string | null;
    tags: string[];
    notices: { type: string; date: string | null; doi: string }[];
  };
  fullText: { heading: string; paragraphs: string[] }[] | null;
  cells: {
    column_key: string;
    value: string | null;
    quote: string | null;
    section: string | null;
    basis: string;
    status: string;
    origin: string;
    edited: boolean;
  }[];
  columns: { key: string; label: string }[];
  screening: {
    decision: string;
    reason: string | null;
    actor: string;
    created_at: string;
  }[];
  gaps: {
    id: string;
    code: string;
    title: string;
    relation: string;
    quote: string | null;
  }[];
};

const STATUS_TEXT: Record<string, string> = {
  not_reported: 'Not reported',
  unverifiable: 'Unverifiable — no verbatim passage',
  not_extracted: 'Not extracted',
  error: 'Error',
};

export default function PaperDetail() {
  const { paperId } = useParams<{ paperId: string }>();
  const { data: project } = useProject();
  const id = project.project.id;
  const owner = project.access === 'owner';
  const { data, error, loading, reload } = useApi<Detail>(
    `/api/projects/${id}/papers/${paperId}`,
  );
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => {
    if (data)
      queueMicrotask(() => {
        setNotes(data.paper.notes ?? '');
        setTags(data.paper.tags.join(', '));
      });
  }, [data?.paper.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  const { paper } = data;
  const cell = (key: string) => data.cells.find((c) => c.column_key === key);

  const saveNotes = async () => {
    setSaving(true);
    setSaveMsg(null);
    try {
      await api(`/api/projects/${id}/papers/${paper.id}`, {
        method: 'PATCH',
        json: {
          notes: notes || null,
          tags: tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 20),
        },
      });
      setSaveMsg('Saved.');
    } catch (e) {
      setSaveMsg((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        title={paper.title}
        eyebrow={
          <div className="flex flex-wrap gap-2">
            <span className="font-mono text-[12px] text-muted">
              {paper.ref}
            </span>
            <Badge
              tone={
                paper.screening === 'included'
                  ? 'blue'
                  : paper.screening === 'excluded'
                    ? 'closed'
                    : 'neutral'
              }
            >
              {paper.screening}
            </Badge>
            <Badge tone={paper.fulltext_status === 'read' ? 'blue' : 'neutral'}>
              {paper.fulltext_status === 'read'
                ? 'Full text read'
                : 'Abstract only'}
            </Badge>
            {paper.study_type && (
              <Badge>
                {STUDY_TYPE_LABELS[paper.study_type as StudyType] ??
                  paper.study_type}
              </Badge>
            )}
            {paper.is_preprint && <Badge tone="warn">Preprint</Badge>}
            {paper.is_retracted && <Badge tone="danger">Retracted</Badge>}
          </div>
        }
        subtitle={`${paper.authors.map((a) => a.name).join(', ') || 'Unknown authors'} · ${paper.year ?? 'n.d.'}${paper.venue ? ` · ${paper.venue}` : ''}`}
        actions={
          paper.url && (
            <a
              href={paper.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold hover:border-line-strong hover:bg-hover"
            >
              Open source <ExternalLink className="size-4" aria-hidden />
            </a>
          )
        }
      />

      {paper.is_retracted && (
        <div className="mb-4">
          <Notice tone="danger" title="Retracted">
            This paper has been retracted. Do not rely on it as evidence.
          </Notice>
        </div>
      )}
      {data.uploads?.length > 0 && (
        <Card className="mb-5 p-3">
          <h2 className="mb-3 font-semibold">PDF reader</h2>
          <iframe
            title={`PDF: ${paper.title}`}
            src={`/api/projects/${id}/files/${data.uploads[0].id}`}
            className="h-[720px] w-full rounded-lg border border-line"
          />
          <a
            href={`/api/projects/${id}/files/${data.uploads[0].id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 block text-sm text-brand"
          >
            Open PDF in a separate tab
          </a>
        </Card>
      )}
      {paper.notices.length > 0 && (
        <div className="mb-4">
          <Notice tone="warn" title="Crossref notices">
            {paper.notices.map((n) => (
              <p key={n.doi}>
                {n.type} ({n.date ?? 'date not stated'}) ·{' '}
                <a
                  className="text-brand"
                  href={`https://doi.org/${n.doi}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {n.doi}
                </a>
              </p>
            ))}
          </Notice>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Related literature"
              subtitle="Actual citation links in this project"
            />
            <div className="space-y-3 p-5 text-sm">
              {data.related?.map((p) => (
                <Link
                  key={p.id}
                  href={`/app/project/${id}/literature/${p.id}`}
                  className="block text-brand"
                >
                  {p.ref} · {p.title} ({p.year ?? 'Year unknown'})
                </Link>
              ))}
              {!data.related?.length && (
                <p className="text-muted">
                  Related papers found in this project appear here.
                </p>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="Abstract" />
            <p className="p-5 text-[15px] leading-relaxed">
              {paper.abstract ?? (
                <span className="text-muted">
                  No abstract available from the indexes.
                </span>
              )}
            </p>
          </Card>
          <Card>
            <CardHeader
              title="Full text"
              subtitle="Text from a PDF you uploaded. Fetching open-access full text is part of the hosted edition."
              action={
                owner &&
                paper.fulltext_status !== 'read' && (
                  <span className="flex items-center gap-2">
                    <Button size="sm" disabled icon={<FileDown className="size-4" />}>
                      Fetch open-access full text
                    </Button>
                    <HostedBadge />
                  </span>
                )
              }
            />
            <div className="p-5">
              {data.fullText ? (
                <article className="max-h-[640px] space-y-5 overflow-y-auto pr-2">
                  {data.fullText.map((s, i) => (
                    <section key={`${s.heading}-${i}`}>
                      <h3 className="text-base font-semibold">
                        {s.heading}
                      </h3>
                      {s.paragraphs.map((p, j) => (
                        <p key={j} className="mt-2 text-[15px] leading-relaxed">
                          {p}
                        </p>
                      ))}
                    </section>
                  ))}
                </article>
              ) : (
                <p className="text-sm text-muted">
                  Not read. Findings for this paper come from the abstract only. Upload the PDF
                  from Research scope to read it in full.
                </p>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader
              title="Extracted evidence"
              action={
                <Link
                  href={`/app/project/${id}/matrix`}
                  className="text-sm font-semibold text-brand"
                >
                  Matrix →
                </Link>
              }
            />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-line bg-background text-left text-[12px] text-muted">
                    <th className="px-4 py-2 font-medium">Field</th>
                    <th className="px-4 py-2 font-medium">Value</th>
                    <th className="px-4 py-2 font-medium">
                      Exact source passage
                    </th>
                    <th className="px-4 py-2 font-medium">Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {data.columns.map((col) => {
                    const c = cell(col.key);
                    return (
                      <tr
                        key={col.key}
                        className="border-b border-line align-top last:border-0"
                      >
                        <th
                          scope="row"
                          className="px-4 py-2.5 text-left font-medium"
                        >
                          {col.label}
                        </th>
                        <td className="px-4 py-2.5">
                          {c?.status === 'done' && c.value ? (
                            c.value
                          ) : (
                            <span className="text-muted">
                              {STATUS_TEXT[c?.status ?? 'not_extracted'] ??
                                c?.status}
                            </span>
                          )}
                          {c?.edited && (
                            <Badge className="ml-1" tone="violet">
                              Edited by you
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[13px]">
                          {c?.quote ? (
                            <q>{c.quote}</q>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-[12px] text-muted">
                          {c
                            ? `${c.basis === 'full_text' ? 'Full text' : c.basis === 'user' ? 'You' : 'Abstract'}${c.section ? ` · ${c.section}` : ''} · ${c.origin}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Gaps citing this paper" />
            {data.gaps.length === 0 ? (
              <EmptyState title="Not linked to any gap" />
            ) : (
              <ul className="divide-y divide-line">
                {data.gaps.map((g) => (
                  <li
                    key={`${g.id}-${g.relation}`}
                    className="px-5 py-3 text-sm"
                  >
                    <Link
                      href={`/app/project/${id}/gaps/${g.id}`}
                      className="font-medium hover:text-foreground"
                    >
                      <span className="font-mono text-[12px] text-muted">
                        {g.code}
                      </span>{' '}
                      {g.title}
                    </Link>
                    <p className="text-[12px] text-muted">
                      {RELATION_LABELS[g.relation as EvidenceRelation] ??
                        g.relation}
                    </p>
                    {g.quote && (
                      <p className="mt-1 text-[13px]">
                        <q>{g.quote}</q>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {owner && (
            <Card>
              <CardHeader title="Notes and tags" />
              <div className="space-y-3 p-5">
                <Field label="Notes" id="notes">
                  <textarea
                    id="notes"
                    rows={5}
                    className={inputClass}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={5000}
                  />
                </Field>
                <Field label="Tags" id="tags" hint="Comma separated, up to 20.">
                  <input
                    id="tags"
                    className={inputClass}
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                  />
                </Field>
                <Button
                  onClick={saveNotes}
                  loading={saving}
                  icon={<Save className="size-4" />}
                >
                  Save
                </Button>
                {saveMsg && (
                  <p role="status" className="text-sm text-muted">
                    {saveMsg}
                  </p>
                )}
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title="Identifiers" />
            <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 p-5 text-sm">
              {paper.doi && (
                <>
                  <dt className="text-muted">DOI</dt>
                  <dd className="break-all">
                    <a
                      className="text-brand"
                      href={`https://doi.org/${paper.doi}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {paper.doi}
                    </a>
                  </dd>
                </>
              )}
              {paper.pmid && (
                <>
                  <dt className="text-muted">PubMed</dt>
                  <dd>{paper.pmid}</dd>
                </>
              )}
              {paper.pmcid && (
                <>
                  <dt className="text-muted">PMC</dt>
                  <dd>{paper.pmcid}</dd>
                </>
              )}
              {paper.arxiv_id && (
                <>
                  <dt className="text-muted">arXiv</dt>
                  <dd>{paper.arxiv_id}</dd>
                </>
              )}
              <dt className="text-muted">Citations</dt>
              <dd>{paper.cited_by ?? 'Not reported'}</dd>
              <dt className="text-muted">Sources</dt>
              <dd>{paper.providers.join(', ')}</dd>
            </dl>
          </Card>
          <Card>
            <CardHeader title="Screening history" />
            {data.screening.length === 0 ? (
              <p className="p-5 text-sm text-muted">Not screened yet.</p>
            ) : (
              <ol className="space-y-2 p-5 text-sm">
                {data.screening.map((s, i) => (
                  <li key={i}>
                    <Badge>{s.decision}</Badge>{' '}
                    <span className="text-muted">
                      {s.actor === 'user' ? 'You' : 'Engine'} ·{' '}
                      {timeAgo(s.created_at)}
                    </span>
                    {s.reason && (
                      <p className="mt-0.5 text-[13px]">{s.reason}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card>
            <CardHeader
              title="Provenance"
              subtitle="Every search that found this paper."
            />
            <ul className="divide-y divide-line text-sm">
              {paper.found_by.map((f, i) => (
                <li key={`${f.search_id}-${i}`} className="px-5 py-2.5">
                  <p>{f.query}</p>
                  <p className="text-[12px] text-muted">
                    {f.provider} · {f.purpose} · {fmtDate(f.at)}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
