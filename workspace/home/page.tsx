'use client';

import Link from '@/lib/nav/link';
import { Bookmark, FileText, FolderOpen, Layers, MoreHorizontal, Sparkles, Target } from 'lucide-react';
import { timeAgo, useApi } from '@/lib/client/api';
import { useMe } from '@/components/app/AppShell';
import { DiscoverForm } from '@/components/DiscoverForm';
import { Avatar, Badge, ButtonLink, Card, CardHeader, EmptyState, ErrorState, Loading, Notice, Progress, Stat } from '@/components/ui';

type Dashboard = {
  projects: { id: string; title: string; status: string; updated_at: string; counts: Record<string, number>; lastJob: { status: string; progress: number; message: string | null } | null }[];
  activity: { kind: string; created_at: string; detail: string | null; code: string; title: string; gap_id: string | null; project_id: string }[];
  jobs: { id: string; kind: string; status: string; progress: number; message: string | null; project_id: string; title: string }[];
  totals: { projects: number; saved: number; analyzed: number; running: number; alerts: number };
  usage: any; ai: boolean;
};

export default function Home() {
  const { me } = useMe();
  const { data, error, reload } = useApi<Dashboard>('/api/me?view=dashboard', { poll: (d) => d.totals.running > 0, interval: 6000 });
  const first = me?.user?.name.split(/\s+/)[0];
  return (
    <div className="mx-auto max-w-screen-xl px-4 py-6 lg:px-8 lg:py-7">
      <h1 className="text-xl font-semibold tracking-tight">Welcome back{first ? `, ${first}` : ''}</h1>
      <p className="mt-1 text-sm text-muted">Discover, investigate and develop research gaps with real academic evidence.</p>

      <section className="mt-6 rounded-xl border border-line bg-gradient-to-b from-hover to-surface p-5 sm:p-6" aria-labelledby="start">
        <p className="text-[13px] font-medium text-muted">Research gap discovery</p>
        <h2 id="start" className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">Find the research that hasn&apos;t been done yet.</h2>
        <div className="mt-4"><DiscoverForm compact examples={false} /></div>
        <p className="mt-2 text-[13px] text-muted">Need advanced options or want to validate your own gap? <Link href="/app/new" className="font-semibold text-brand">Set up a project</Link>.</p>
      </section>

      {data && !data.ai && <div className="mt-4"><Notice tone="warn" title="Rule-only mode">AI is not configured on this server; results use literal author statements and rule-based screening only.</Notice></div>}
      <ErrorState error={error} retry={reload} />
      {!data && !error && <div className="mt-6"><Loading /></div>}
      {data && (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Active projects" value={data.totals.projects} icon={<Layers className="size-5" />} />
            <Stat label="Saved research gaps" value={data.totals.saved} icon={<Target className="size-5" />} />
            <Stat label="Papers included" value={data.totals.analyzed} icon={<FileText className="size-5" />} />
            <Stat label="Running investigations" value={data.totals.running} icon={<Sparkles className="size-5" />} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardHeader title="Your research projects" action={<Link href="/app/projects" className="text-sm font-semibold text-brand">View all projects →</Link>} />
              {data.projects.length === 0 ? (
                <EmptyState icon={<FolderOpen className="size-5" />} title="No projects yet" action={<ButtonLink href="/app/new" variant="primary">Start a project</ButtonLink>}>Start from a topic above, or set up a project with your own scope.</EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {data.projects.map((p) => (
                    <li key={p.id} className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-[#fafafa]">
                      <Avatar name={p.title} size="lg" />
                      <Link href={`/app/project/${p.id}/overview`} className="min-w-0 flex-1">
                        <p className="truncate font-semibold hover:underline">{p.title}</p>
                        <p className="text-[12px] text-muted">{p.counts.included} papers · {p.counts.openGaps} open gaps · {p.lastJob && ['queued', 'running'].includes(p.lastJob.status) ? 'Discovery running' : `Updated ${timeAgo(p.updated_at)}`}</p>
                      </Link>
                      <div className="hidden w-40 sm:block">{p.lastJob ? <Progress value={p.lastJob.progress} label={`${p.title} progress`} /> : <span className="text-[12px] text-muted">Not run</span>}</div>
                      <Link href={`/app/project/${p.id}/overview`} className="grid size-10 place-items-center rounded-lg text-muted hover:bg-hover" aria-label={`Open ${p.title}`}><MoreHorizontal className="size-4" /></Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader title="Recent activity" />
                {data.activity.length === 0 ? <p className="p-5 text-sm text-muted">Activity from your projects will appear here.</p> : (
                  <ul className="divide-y divide-line">
                    {data.activity.map((a, i) => (
                      <li key={i} className="flex gap-3 px-5 py-3 text-sm">
                        {a.kind === 'job' ? <Sparkles className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden /> : <Bookmark className="mt-0.5 size-4 shrink-0 text-violet" aria-hidden />}
                        <div className="min-w-0 flex-1">
                          <Link href={a.gap_id ? `/app/project/${a.project_id}/gaps/${a.gap_id}` : `/app/project/${a.project_id}/overview`} className="font-medium hover:text-foreground">{a.kind === 'job' ? a.title : `${a.code} ${a.title}`}</Link>
                          <p className="truncate text-[12px] text-muted">{a.detail}</p>
                        </div>
                        <span className="shrink-0 text-[12px] text-muted">{timeAgo(a.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              {data.jobs.length > 0 && (
                <Card>
                  <CardHeader title="Jobs needing attention" subtitle="Running, failed or partial runs you can resume" />
                  <ul className="divide-y divide-line">
                    {data.jobs.map((j) => (
                      <li key={j.id} className="px-5 py-3 text-sm">
                        <div className="flex items-center gap-2"><Badge tone={j.status === 'failed' ? 'danger' : j.status === 'partial' ? 'warn' : 'blue'}>{j.status}</Badge><Link href={`/app/project/${j.project_id}/overview`} className="truncate font-medium hover:text-foreground">{j.title}</Link></div>
                        <p className="mt-1 truncate text-[12px] text-muted">{j.kind}: {j.message}</p>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
