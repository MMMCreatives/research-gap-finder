'use client';

import Link from '@/lib/nav/link';
import { Bookmark } from 'lucide-react';
import { timeAgo, useApi } from '@/lib/client/api';
import { GAP_TYPE_LABELS, type GapType } from '@/lib/research/taxonomy';
import { Badge, ButtonLink, Card, EmptyState, ErrorState, GradeBadge, Loading, PageHeader, StatusBadge } from '@/components/ui';

export default function SavedGaps() {
  const { data, error, loading, reload } = useApi<{ gaps: any[] }>('/api/me?view=saved');
  return (
    <div className="mx-auto max-w-screen-xl px-4 py-6 lg:px-8 lg:py-7">
      <PageHeader title="Saved gaps" subtitle="Gaps you saved across all projects. Status and evidence stay live; open a gap to see its history." />
      <ErrorState error={error} retry={reload} />
      {loading && <Loading />}
      {data?.gaps.length === 0 && <Card><EmptyState icon={<Bookmark className="size-5" />} title="No saved gaps yet" action={<ButtonLink href="/app/projects">Go to projects</ButtonLink>}>Open a gap and choose Save to keep it here.</EmptyState></Card>}
      <div className="grid gap-3 md:grid-cols-2">
        {data?.gaps.map((g) => (
          <Card key={g.id} as="article" className="p-4">
            <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{g.code}</span><StatusBadge status={g.status} /><GradeBadge grade={g.grade} />{g.monitored ? <Badge tone="violet">Monitored</Badge> : null}</div>
            <Link href={`/app/project/${g.project_id}/gaps/${g.id}`} className="mt-2 block text-[15px] font-semibold leading-snug hover:underline">{g.title}</Link>
            <p className="mt-1 line-clamp-2 text-sm text-muted">{g.unresolved ?? g.statement}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">{(g.types as GapType[]).map((t) => <Badge key={t}>{GAP_TYPE_LABELS[t]}</Badge>)}</div>
            <p className="mt-2 text-[12px] text-muted">{g.project_title} · updated {timeAgo(g.updated_at)}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
