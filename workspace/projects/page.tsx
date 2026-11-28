'use client';

import Link from '@/lib/nav/link';
import { useState } from 'react';
import { Archive, ArchiveRestore, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, timeAgo, useApi } from '@/lib/client/api';
import { Avatar, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Loading, PageHeader, Progress, Tabs } from '@/components/ui';

type Project = { id: string; title: string; topic: string; mode: string; depth: string; updated_at: string; counts: Record<string, number>; lastJob: { status: string; progress: number } | null };

export default function Projects() {
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const { data, error, loading, reload } = useApi<{ projects: Project[] }>(`/api/projects${tab === 'archived' ? '?archived=1' : ''}`);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const act = async (id: string, init: Parameters<typeof api>[1]) => {
    setActionError(null);
    try { await api(`/api/projects/${id}`, init); await reload(); } catch (e) { setActionError(e as ApiError); }
  };
  return (
    <div className="mx-auto max-w-screen-xl px-4 py-6 lg:px-8 lg:py-7">
      <PageHeader title="Projects" subtitle="Each project keeps its scope, papers, evidence, gaps and reports." actions={<ButtonLink href="/app/new" variant="primary" icon={<Plus className="size-4" />}>New research</ButtonLink>} />
      <Tabs label="Project list" value={tab} onChange={setTab} tabs={[{ id: 'active', label: 'Active' }, { id: 'archived', label: 'Archived' }]} />
      <div className="mt-4 space-y-3">
        <ErrorState error={error ?? actionError} retry={reload} />
        {loading && <Loading />}
        {data?.projects.length === 0 && <Card><EmptyState icon={<FolderOpen className="size-5" />} title={tab === 'active' ? 'No active projects' : 'No archived projects'} action={tab === 'active' && <ButtonLink href="/app/new" variant="primary">Start a project</ButtonLink>} /></Card>}
        {data?.projects.map((p) => (
          <Card key={p.id} as="article" className="flex flex-wrap items-center gap-4 p-4 transition-[border-color,box-shadow] hover:border-line-strong hover:shadow-[0_4px_16px_rgba(0,0,0,0.05)]">
            <Avatar name={p.title} size="lg" />
            <Link href={`/app/project/${p.id}/overview`} className="group min-w-0 flex-1">
              <p className="font-semibold group-hover:underline">{p.title}</p>
              <p className="mt-0.5 text-[13px] text-muted">{p.counts.papers} papers · {p.counts.included} included · {p.counts.openGaps} open gaps · {p.counts.savedGaps} saved · updated {timeAgo(p.updated_at)}</p>
              <div className="mt-1.5 flex gap-2"><Badge>{p.mode}</Badge><Badge>{p.depth}</Badge>{p.lastJob && <Badge tone={p.lastJob.status === 'failed' ? 'danger' : p.lastJob.status === 'partial' ? 'warn' : 'blue'}>{p.lastJob.status}</Badge>}</div>
            </Link>
            <div className="w-40">{p.lastJob && <Progress value={p.lastJob.progress} label={`${p.title} progress`} />}</div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" icon={tab === 'active' ? <Archive className="size-4" /> : <ArchiveRestore className="size-4" />} onClick={() => act(p.id, { method: 'PATCH', json: { archived: tab === 'active' } })}>{tab === 'active' ? 'Archive' : 'Restore'}</Button>
              <Button size="sm" variant="danger" icon={<Trash2 className="size-4" />} onClick={() => { if (confirm(`Delete "${p.title}" and all its papers, gaps and reports? This cannot be undone.`)) void act(p.id, { method: 'DELETE' }); }}>Delete</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
