'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, CircleDashed, Loader2, XCircle, MinusCircle } from 'lucide-react';
import { api, ApiError, timeAgo, useApi } from '@/lib/client/api';
import { Badge, Button, Progress, cx } from '../ui';

export const STAGE_LABELS: Record<string, string> = {
  scope: 'Plan the search', retrieve: 'Search and deduplicate', screen: 'Screen papers', read: 'Read open-access full text', extract: 'Extract evidence',
  detect: 'Map evidence and detect gaps', challenge: 'Challenge each gap', finalize: 'Grade and finish', develop: 'Develop the opportunity',
  new_literature: 'Search for new literature', notices: 'Check corrections and retractions',
};
const ORDER = ['scope', 'retrieve', 'screen', 'read', 'extract', 'detect', 'challenge', 'finalize'];
export const ACTIVE = (status?: string) => status === 'queued' || status === 'running';

type JobView = { job: { id: string; kind: string; status: string; stage: string | null; progress: number; message: string | null; stages: Record<string, { status: string; error?: string }>; usage: Record<string, any>; created_at: string; finished_at: string | null }; events: { id: number; level: string; stage: string | null; message: string; created_at: string }[] };

const STATUS_TONE: Record<string, 'blue' | 'warn' | 'danger' | 'closed' | 'neutral'> = { queued: 'neutral', running: 'blue', succeeded: 'blue', partial: 'warn', failed: 'danger', cancelled: 'closed' };

/**
 * Drives a job while it is active: keeps one "advance" request in flight, and the server runs the next
 * slice of work inside that request. Several viewers of one job are safe (the server admits one runner);
 * a request that returns quickly (someone else is running it) waits before asking again.
 */
function useJobDriver(jobId: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    void (async () => {
      while (!stopped) {
        const started = Date.now();
        let status: string | undefined;
        try {
          const result = await api<{ job: { status: string } | null }>(`/api/jobs/${jobId}`, { method: 'POST', json: { action: 'advance' } });
          status = result.job?.status;
        } catch {
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
        if (!ACTIVE(status)) return;
        if (Date.now() - started < 2000) await new Promise((r) => setTimeout(r, 3000));
      }
    })();
    return () => { stopped = true; };
  }, [jobId, active]);
}

/** Polls a job until it ends; shows stages, partial failures and the event log. */
export function JobProgress({ jobId, onDone, canRetry = true, compact = false }: { jobId: string; onDone?: () => void; canRetry?: boolean; compact?: boolean }) {
  const [showLog, setShowLog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data, reload } = useApi<JobView>(`/api/jobs/${jobId}`, {
    poll: (d) => {
      const active = ACTIVE(d.job.status);
      if (!active) onDone?.();
      return active;
    },
    interval: 2500,
  });
  useJobDriver(jobId, ACTIVE(data?.job.status));
  if (!data) return <div className="h-24 animate-pulse rounded-xl bg-line/50" role="status"><span className="sr-only">Loading job</span></div>;
  const { job, events } = data;
  const stageNames = job.kind === 'discovery' ? ORDER : Object.keys(job.stages);
  const act = async (action: 'cancel' | 'retry') => {
    setBusy(true); setError(null);
    try { await api(`/api/jobs/${jobId}`, { method: 'POST', json: { action } }); await reload(); }
    catch (e) { setError((e as ApiError).message); }
    finally { setBusy(false); }
  };
  const warnings = events.filter((e) => e.level !== 'info');
  return (
    <div className="rounded-xl border border-line bg-surface p-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={STATUS_TONE[job.status]}>{job.status === 'running' ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}{job.status}</Badge>
        <p className="min-w-0 flex-1 text-sm">{job.message}</p>
        {ACTIVE(job.status) && <Button size="sm" variant="ghost" onClick={() => act('cancel')} loading={busy}>Cancel</Button>}
        {canRetry && ['failed', 'partial', 'cancelled'].includes(job.status) && <Button size="sm" onClick={() => act('retry')} loading={busy}>Retry</Button>}
      </div>
      <div className="mt-3"><Progress value={job.progress} label="Job progress" /></div>
      {!compact && (
        <ol className="mt-4 grid gap-1.5 text-sm sm:grid-cols-2">
          {stageNames.map((name) => {
            const s = job.stages[name]?.status ?? 'pending';
            const Icon = s === 'done' ? CheckCircle2 : s === 'failed' ? XCircle : s === 'running' ? Loader2 : s === 'skipped' ? MinusCircle : CircleDashed;
            return (
              <li key={name} className="flex items-center gap-2">
                <Icon className={cx('size-4 shrink-0', s === 'done' && 'text-brand', s === 'failed' && 'text-danger', s === 'running' && 'animate-spin text-brand', s === 'pending' && 'text-muted')} aria-hidden />
                <span className={cx(s === 'pending' && 'text-muted')}>{STAGE_LABELS[name] ?? name}</span>
                <span className="sr-only">: {s}</span>
                {job.stages[name]?.error && <span className="truncate text-[12px] text-danger" title={job.stages[name].error}>— {job.stages[name].error}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {job.usage?.ai === false && <p className="mt-3 text-[12px] text-warn">AI is not configured on this server: screening is rule-based, only literal author statements are extracted, and challenge results are not judged.</p>}
      {warnings.length > 0 && <p className="mt-2 text-[12px] text-warn">{warnings.length} warning{warnings.length === 1 ? '' : 's'} (failed sources or stages). See the log.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <button onClick={() => setShowLog(!showLog)} className="mt-3 text-[13px] font-medium text-brand" aria-expanded={showLog}>{showLog ? 'Hide' : 'Show'} activity log ({events.length})</button>
      {showLog && (
        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded-lg bg-background p-3 font-mono text-[12px]">
          {events.map((e) => <li key={e.id} className={cx(e.level === 'warn' && 'text-warn', e.level === 'error' && 'text-danger')}>{timeAgo(e.created_at)} · {e.stage ?? 'job'} · {e.message}</li>)}
        </ul>
      )}
    </div>
  );
}
