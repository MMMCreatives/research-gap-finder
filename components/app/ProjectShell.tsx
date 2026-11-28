'use client';

import Link from '@/lib/nav/link';
import { useParams, usePathname } from '@/lib/nav';
import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  Grid3x3,
  LayoutDashboard,
  Search,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { useApi } from '@/lib/client/api';
import { ACTIVE, JobProgress } from '../research/JobProgress';
import { HOSTED_URL } from '@/lib/edition';
import { ErrorState, Loading, cx } from '../ui';

export type ProjectData = {
  project: {
    id: string;
    owner_id: string | null;
    title: string;
    mode: string;
    topic: string;
    objective: string | null;
    statement: string | null;
    discipline: string | null;
    level: string | null;
    depth: 'quick' | 'deep' | 'comprehensive';
    status: string;
    scope: any;
    created_at: string;
    updated_at: string;
  };
  counts: {
    papers: number;
    included: number;
    fulltext: number;
    gaps: number;
    openGaps: number;
    supportedGaps: number;
    closedGaps: number;
    savedGaps: number;
  };
  lastJob: {
    id: string;
    status: string;
    stage: string | null;
    progress: number;
    message: string | null;
  } | null;
  jobs: {
    id: string;
    kind: string;
    status: string;
    message: string | null;
    created_at: string;
    usage: any;
  }[];
  topGaps: any[];
  ai: boolean;
  access: 'owner' | 'anonymous';
};

const ProjectContext = createContext<{
  data: ProjectData;
  reload: () => void;
} | null>(null);
export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('useProject outside ProjectShell');
  return value;
}

type NavItem = readonly [string, string, typeof LayoutDashboard];
const GROUPS: { label: string; items: readonly NavItem[] }[] = [
  {
    label: 'Investigation',
    items: [
      ['overview', 'Overview', LayoutDashboard],
      ['scope', 'Research scope', SlidersHorizontal],
      ['discovery', 'Discovery', Search],
      ['literature', 'Literature', BookOpen],
      ['matrix', 'Evidence matrix', Grid3x3],
      ['gaps', 'Research gaps', Target],
    ],
  },
];

export function ProjectShell({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const { data, error, reload } = useApi<ProjectData>(`/api/projects/${id}`, {
    poll: (d) => ACTIVE(d.lastJob?.status),
    interval: 5000,
  });
  const section = pathname.split('/')[4] ?? 'overview';
  const current = GROUPS.flatMap((g) => g.items).find(
    ([key]) => key === section,
  );
  if (error)
    return (
      <div className="p-6">
        <ErrorState error={error} retry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="p-6">
        <Loading />
      </div>
    );
  return (
    <ProjectContext
      value={{
        data,
        reload: () => {
          void reload();
        },
      }}
    >
      <div className="flex min-h-full flex-col lg:flex-row">
        <nav
          aria-label="Project"
          className={cx(
            'shrink-0 border-b border-line bg-[#fafafa] lg:sticky lg:top-[calc(60px+0.5rem)] lg:h-[calc(100vh-60px-1rem)] lg:overflow-y-auto lg:rounded-bl-xl lg:border-b-0 lg:border-r',
            collapsed ? 'lg:w-14' : 'lg:w-60',
          )}
        >
          <button
            onClick={() => setCollapsed((v) => !v)}
            aria-label={
              collapsed
                ? 'Expand project navigation'
                : 'Collapse project navigation'
            }
            className="mx-auto hidden min-h-11 w-full items-center justify-center border-b border-line text-[13px] font-medium text-muted hover:text-foreground lg:flex"
          >
            {collapsed ? '›' : '‹  Project navigation'}
          </button>
          <div className="hidden px-4 pb-2 pt-5 lg:block">
            <p className="text-[12px] font-medium text-muted">
              Current project
            </p>
            {!collapsed && (
              <p className="mt-1 line-clamp-2 text-sm font-semibold">
                {data.project.title}
              </p>
            )}
          </div>
          <div className="flex gap-1 overflow-x-auto px-3 py-2 lg:block lg:space-y-4 lg:overflow-visible lg:py-3">
            {GROUPS.map((group) => (
              <div key={group.label} className="contents lg:block">
                {!collapsed && (
                  <p className="hidden px-3 pb-1 text-[12px] font-medium text-muted lg:block">
                    {group.label}
                  </p>
                )}
                {group.items.map(([key, label, Icon]) => {
                  const active = section === key;
                  return (
                    <Link
                      key={key}
                      href={`/app/project/${id}/${key}`}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'flex min-h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-[13.5px] transition-colors',
                        active
                          ? 'bg-surface font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-foreground/75 hover:bg-black/5 hover:text-foreground',
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className={collapsed ? 'lg:sr-only' : ''}>
                        {label}
                      </span>
                      {!collapsed &&
                        key === 'gaps' &&
                        data.counts.openGaps > 0 && (
                          <span className="ml-auto rounded-md border border-line bg-surface px-1.5 text-[11px] tabular-nums text-muted">
                            {data.counts.openGaps}
                          </span>
                        )}
                    </Link>
                  );
                })}
              </div>
            ))}
            {!collapsed && (
              <a
                href={HOSTED_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-2 hidden min-h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] text-muted hover:bg-black/5 hover:text-foreground lg:flex"
              >
                <ExternalLink className="size-4 shrink-0" aria-hidden />
                Landscape, reports & more
              </a>
            )}
          </div>
        </nav>
        <div className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          <nav
            aria-label="Breadcrumb"
            className="mb-3 flex flex-wrap items-center gap-1 text-[13px] text-muted"
          >
            <Link href="/app/projects" className="hover:text-foreground">
              Projects
            </Link>
            <ChevronRight className="size-3.5" aria-hidden />
            <Link
              href={`/app/project/${id}/overview`}
              className="max-w-[40ch] truncate hover:text-foreground"
            >
              {data.project.title}
            </Link>
            {current && section !== 'overview' && (
              <>
                <ChevronRight className="size-3.5" aria-hidden />
                <span className="font-medium text-foreground">{current[1]}</span>
              </>
            )}
          </nav>
          {data.lastJob &&
            ACTIVE(data.lastJob.status) &&
            section !== 'overview' && (
              <div className="mb-4">
                <JobProgress
                  jobId={data.lastJob.id}
                  compact
                  onDone={() => {
                    void reload();
                  }}
                />
              </div>
            )}
          {children}
        </div>
      </div>
    </ProjectContext>
  );
}
