'use client';

import Link from '@/lib/nav/link';
import { PaperIntake } from '@/components/research/PaperIntake';
import { useEffect, useMemo, useState } from 'react';
import {
  PaperToolbar,
  type Facets,
  type Filters,
} from '@/components/research/PaperList';
import { BookOpen, LayoutGrid, List } from 'lucide-react';
import { useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { authorsShort } from '@/components/research/Evidence';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  cx,
} from '@/components/ui';
import {
  STUDY_TYPE_LABELS,
  type StudyType,
} from '@/lib/research/sources/types';

type Paper = {
  id: string;
  ref: string;
  title: string;
  authors: { name: string }[];
  year: number | null;
  venue: string | null;
  study_type: string | null;
  fulltext_status: string;
  is_retracted: boolean;
  is_preprint: boolean;
  abstract: string | null;
  tags: string[];
  notices: unknown[];
};
const PAGE = 25;

function Badges({ p, links }: { p: Paper; links: number }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge tone={p.fulltext_status === 'read' ? 'blue' : 'neutral'}>
        {p.fulltext_status === 'read' ? 'Full text' : 'Abstract only'}
      </Badge>
      {p.study_type && (
        <Badge>
          {STUDY_TYPE_LABELS[p.study_type as StudyType] ?? p.study_type}
        </Badge>
      )}
      {p.is_preprint && <Badge tone="warn">Preprint</Badge>}
      {p.is_retracted && <Badge tone="danger">Retracted</Badge>}
      {p.notices.length > 0 && !p.is_retracted && (
        <Badge tone="warn">Correction notice</Badge>
      )}
      {links > 0 && (
        <Badge tone="violet">
          {links} gap{links === 1 ? '' : 's'}
        </Badge>
      )}
      {p.tags.map((t) => (
        <Badge key={t}>#{t}</Badge>
      ))}
    </div>
  );
}

export default function LiteraturePage() {
  const { data } = useProject();
  const id = data.project.id;
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [filters, setFiltersState] = useState<Filters>({});
  const setFilters = (f: Filters) => {
    setFiltersState(f);
    setOffset(0);
  };
  const params = useMemo(() => {
    const sp = new URLSearchParams({
      screening: 'included',
      limit: String(PAGE),
      offset: String(offset),
    });
    if (query) sp.set('q', query);
    if (filters.year?.length) sp.set('year', filters.year.join(','));
    if (filters.method?.length) sp.set('method', filters.method.join(','));
    if (filters.tag?.length) sp.set('tag', filters.tag.join(','));
    // Journal names can contain commas, so each goes in its own param.
    for (const v of filters.venue ?? []) sp.append('venue', v);
    return sp.toString();
  }, [offset, query, filters]);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const {
    data: list,
    error,
    loading,
    reload,
  } = useApi<{
    total: number;
    papers: Paper[];
    gapLinks: Record<string, number>;
    facets?: Facets;
  }>(`/api/projects/${id}/papers?${params}`);
  // Keep the last facet list while a filtered page loads, so the menu does not flicker.
  const [facets, setFacets] = useState<Facets>({});
  if (list?.facets && list.facets !== facets) setFacets(list.facets);
  const filtered =
    query !== '' || Object.values(filters).some((v) => v?.length);

  return (
    <>
      <PageHeader
        title="Literature"
        subtitle="Included papers. Basis is always labelled: findings from abstracts are never treated as full text."
        actions={
          <div
            className="flex rounded-lg border border-line bg-hover p-0.5"
            role="group"
            aria-label="View"
          >
            <button
              onClick={() => setView('table')}
              aria-pressed={view === 'table'}
              className={cx(
                'flex min-h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium',
                view === 'table'
                  ? 'bg-surface text-foreground shadow-sm'
                  : 'text-muted hover:text-foreground',
              )}
            >
              <List className="size-4" aria-hidden />
              Table
            </button>
            <button
              onClick={() => setView('cards')}
              aria-pressed={view === 'cards'}
              className={cx(
                'flex min-h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium',
                view === 'cards'
                  ? 'bg-surface text-foreground shadow-sm'
                  : 'text-muted hover:text-foreground',
              )}
            >
              <LayoutGrid className="size-4" aria-hidden />
              Cards
            </button>
          </div>
        }
      />
      {data.access === 'owner' && (
        <PaperIntake
          projectId={id}
          onDone={() => {
            void reload();
          }}
        />
      )}
      <PaperToolbar
        facets={{
          year: facets.year ?? [],
          method: facets.method ?? [],
          tag: facets.tag ?? [],
          venue: facets.venue ?? [],
        }}
        filters={filters}
        onFilters={setFilters}
        q={q}
        onQ={setQ}
        total={list?.total}
        searchLabel="Filter by title or abstract words"
      />
      <ErrorState error={error} retry={reload} />
      {loading && !list ? (
        <Loading />
      ) : !list || list.papers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BookOpen className="size-5" />}
            title={
              filtered ? 'No included paper matches' : 'No included papers yet'
            }
          >
            Run discovery or include papers from the screening queue.
          </EmptyState>
        </Card>
      ) : view === 'table' ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line bg-[#fafafa] text-left text-[12px] text-muted">
                <th className="px-4 py-2 font-medium">Ref</th>
                <th className="px-4 py-2 font-medium">Paper</th>
                <th className="px-4 py-2 font-medium">Year</th>
                <th className="px-4 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {list.papers.map((p) => (
                <tr
                  key={p.id}
                  className="border-b border-line align-top transition-colors last:border-0 hover:bg-[#fafafa]"
                >
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-[12px] text-muted">
                    {p.ref}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/app/project/${id}/literature/${p.id}`}
                      className="font-medium hover:underline"
                    >
                      {p.title}
                    </Link>
                    <p className="text-[12px] text-muted">
                      {authorsShort(p.authors)}
                      {p.venue ? ` · ${p.venue}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{p.year ?? '—'}</td>
                  <td className="px-4 py-3">
                    <Badges p={p} links={list.gapLinks[p.id] ?? 0} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.papers.map((p) => (
            <Card key={p.id} as="article" className="p-4">
              <span className="font-mono text-[12px] text-muted">{p.ref}</span>
              <Link
                href={`/app/project/${id}/literature/${p.id}`}
                className="mt-1 block font-medium hover:underline"
              >
                {p.title}
              </Link>
              <p className="text-[12px] text-muted">
                {authorsShort(p.authors)} ({p.year ?? 'n.d.'})
                {p.venue ? ` · ${p.venue}` : ''}
              </p>
              {p.abstract && (
                <p className="mt-2 line-clamp-3 text-[13px] text-muted">
                  {p.abstract}
                </p>
              )}
              <div className="mt-3">
                <Badges p={p} links={list.gapLinks[p.id] ?? 0} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {list && list.total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-muted">
            {offset + 1}–{Math.min(offset + PAGE, list.total)} of {list.total}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              disabled={offset + PAGE >= list.total}
              onClick={() => setOffset(offset + PAGE)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
