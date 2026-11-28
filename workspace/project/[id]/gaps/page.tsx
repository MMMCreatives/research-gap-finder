'use client';

import Link from '@/lib/nav/link';
import { useRouter } from '@/lib/nav';
import { useMemo, useState } from 'react';
import { Download, GitCompare, Merge, Plus, Target } from 'lucide-react';
import { api, ApiError, timeAgo, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { HostedBadge } from '@/components/Hosted';
import { Badge, Button, Card, EmptyState, ErrorState, Field, GradeBadge, Loading, Modal, PageHeader, StatusBadge, Tabs, inputClass, Select } from '@/components/ui';
import { CONDITION_LABELS, GAP_TYPE_LABELS, STATUS_LABELS, type GapType } from '@/lib/research/taxonomy';

type View = 'open' | 'author' | 'inferred' | 'saved' | 'closed';
type GapRow = { id: string; code: string; title: string; statement: string; status: any; grade: any; types: GapType[]; origin: string; updated_at: string; saved: boolean; evidenceCounts: Record<string, number> };

export default function GapsPage() {
  const { data: project } = useProject();
  const router = useRouter();
  const id = project.project.id;
  const owner = project.access === 'owner';
  const [view, setView] = useState<View>('open');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [condition, setCondition] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('relevance');
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [merging, setMerging] = useState(false);
  const params = new URLSearchParams({ ...(view !== 'open' ? { view } : {}), ...(status ? { status } : {}), ...(type ? { type } : {}), ...(condition ? { condition } : {}), ...(q ? { q } : {}), sort });
  const { data, error, loading, reload } = useApi<{ gaps: GapRow[]; counts: Record<string, number> }>(`/api/projects/${id}/gaps?${params}`);
  const toggle = (gid: string) => setSelected((s) => (s.includes(gid) ? s.filter((x) => x !== gid) : [...s, gid]));
  const gaps = data?.gaps ?? [];
  const c = data?.counts;

  return (
    <>
      <PageHeader title="Research gaps" subtitle={c ? `${c.open} open · ${c.supported} supported · ${c.provisional} candidate or provisional · ${c.partial} partially addressed · ${c.closed} closed · ${c.saved} saved` : project.project.topic}
        actions={<>
          <a href={`/api/projects/${id}/export?type=gaps_csv`} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold hover:border-line-strong hover:bg-hover"><Download className="size-4" aria-hidden />Export CSV</a>
          {owner && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add your own gap</Button>}
        </>} />
      <Tabs label="Gap views" value={view} onChange={(v) => { setView(v); setSelected([]); }} tabs={[
        { id: 'open', label: 'All open' }, { id: 'author', label: 'Author-stated' }, { id: 'inferred', label: 'Inferred' }, { id: 'saved', label: 'Saved' }, { id: 'closed', label: 'Closed & rejected' },
      ]} />
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="sr-only" htmlFor="gq">Search gaps</label>
        <input id="gq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search gaps…" className={inputClass} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'Any status' }, ...Object.entries(STATUS_LABELS).map(([k, v]) => ({ value: k, label: v }))]} />
        <Select aria-label="Type" value={type} onChange={setType} options={[{ value: '', label: 'Any type' }, ...Object.entries(GAP_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v }))]} />
        <Select aria-label="Evidence condition" value={condition} onChange={setCondition} options={[{ value: '', label: 'Any condition' }, ...Object.entries(CONDITION_LABELS).map(([k, v]) => ({ value: k, label: v }))]} />
        <Select aria-label="Sort" value={sort} onChange={setSort} prefix="Sort:" options={[{ value: 'relevance', label: 'code' }, { value: 'evidence', label: 'most supporting evidence' }, { value: 'updated', label: 'recently updated' }]} />
      </div>
      {selected.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-soft p-3 text-sm">
          <span>{selected.length} selected</span>
          <span className="flex items-center gap-2"><Button size="sm" icon={<GitCompare className="size-4" />} disabled title="Side-by-side comparison is part of the hosted edition">Compare selected</Button><HostedBadge /></span>
          {owner && <Button size="sm" icon={<Merge className="size-4" />} disabled={selected.length < 2} onClick={() => setMerging(true)}>Merge into…</Button>}
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
        </div>
      )}
      <div className="mt-4"><ErrorState error={error} retry={reload} /></div>
      <Card className="mt-4 overflow-hidden">
        {loading && !data ? <div className="p-4"><Loading /></div> : gaps.length === 0 ? (
          <EmptyState icon={<Target className="size-5" />} title="No gaps in this view">
            Gaps appear only where the retrieved evidence supports them; no minimum number is forced. A topic that is well covered can legitimately produce none. Try another view, add more papers and run again, or add your own gap to challenge.
          </EmptyState>
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <caption className="sr-only">Research gaps</caption>
              <thead><tr className="border-b border-line bg-background text-left text-[13px] text-muted">
                <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select</span></th>
                <th scope="col" className="px-3 py-2">Research gap</th><th scope="col" className="px-3 py-2">Evidence</th><th scope="col" className="px-3 py-2">Status</th><th scope="col" className="px-3 py-2">Updated</th>
              </tr></thead>
              <tbody>
                {gaps.map((g) => (
                  <tr key={g.id} className="border-b border-line last:border-0 hover:bg-background/60">
                    <td className="px-3 py-3 align-top"><input type="checkbox" className="size-4" checked={selected.includes(g.id)} onChange={() => toggle(g.id)} aria-label={`Select ${g.code}`} /></td>
                    <td className="px-3 py-3 align-top">
                      <Link href={`/app/project/${id}/gaps/${g.id}`} className="font-medium hover:text-foreground"><span className="mr-2 font-mono text-[12px] text-muted">{g.code}</span>{g.title}</Link>
                      <div className="mt-1 flex flex-wrap gap-1">{g.types.map((t) => <Badge key={t} tone="violet">{GAP_TYPE_LABELS[t]}</Badge>)}{g.saved && <Badge tone="blue">Saved</Badge>}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top text-[13px] text-muted">{g.evidenceCounts.supporting} supporting<br />{g.evidenceCounts.related} related · {g.evidenceCounts.addressing} addressing</td>
                    <td className="px-3 py-3 align-top"><div className="flex flex-col items-start gap-1"><StatusBadge status={g.status} /><GradeBadge grade={g.grade} /></div></td>
                    <td className="whitespace-nowrap px-3 py-3 align-top text-[13px] text-muted">{timeAgo(g.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {gaps.map((g) => (
                <li key={g.id} className="flex gap-3 p-4">
                  <input type="checkbox" className="mt-1 size-5" checked={selected.includes(g.id)} onChange={() => toggle(g.id)} aria-label={`Select ${g.code}`} />
                  <div className="min-w-0">
                    <Link href={`/app/project/${id}/gaps/${g.id}`} className="font-medium"><span className="mr-2 font-mono text-[12px] text-muted">{g.code}</span>{g.title}</Link>
                    <div className="mt-2 flex flex-wrap gap-1"><StatusBadge status={g.status} /><GradeBadge grade={g.grade} /></div>
                    <p className="mt-1 text-[12px] text-muted">{g.evidenceCounts.supporting} supporting · {g.evidenceCounts.related} related · {g.evidenceCounts.addressing} addressing · {timeAgo(g.updated_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      {adding && <AddGapModal projectId={id} onClose={() => setAdding(false)} onDone={(gid) => router.push(`/app/project/${id}/gaps/${gid}`)} />}
      {merging && <MergeModal projectId={id} gaps={gaps.filter((g) => selected.includes(g.id))} onClose={() => setMerging(false)} onDone={() => { setMerging(false); setSelected([]); void reload(); }} />}
    </>
  );
}

function AddGapModal({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: (id: string) => void }) {
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [types, setTypes] = useState<GapType[]>(['knowledge']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { const r = await api<{ gap: { id: string } }>(`/api/projects/${projectId}/gaps`, { method: 'POST', json: { title, statement, types } }); onDone(r.gap.id); }
    catch (err) { setError(err as ApiError); setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Add your own gap">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">Your gap starts as a candidate with no evidence. Challenge it to search for work that already answers it.</p>
        <Field label="Title" id="ng-title"><input id="ng-title" required minLength={5} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></Field>
        <Field label="Gap statement" id="ng-st"><textarea id="ng-st" required minLength={10} maxLength={2000} rows={4} value={statement} onChange={(e) => setStatement(e.target.value)} className={inputClass} /></Field>
        <fieldset><legend className="mb-1 text-[13px] font-medium">Types</legend>
          <div className="flex flex-wrap gap-2">{(Object.keys(GAP_TYPE_LABELS) as GapType[]).map((t) => (
            <label key={t} className="flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2 text-[13px]"><input type="checkbox" checked={types.includes(t)} onChange={() => setTypes((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t].slice(0, 4)))} />{GAP_TYPE_LABELS[t]}</label>
          ))}</div>
        </fieldset>
        <ErrorState error={error} />
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={!types.length}>Add gap</Button></div>
      </form>
    </Modal>
  );
}

function MergeModal({ projectId, gaps, onClose, onDone }: { projectId: string; gaps: GapRow[]; onClose: () => void; onDone: () => void }) {
  const [target, setTarget] = useState(gaps[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const sources = useMemo(() => gaps.filter((g) => g.id !== target).map((g) => g.id), [gaps, target]);
  const submit = async () => {
    setBusy(true); setError(null);
    try { await api(`/api/projects/${projectId}/gaps/${target}`, { method: 'POST', json: { action: 'merge', sourceIds: sources } }); onDone(); }
    catch (err) { setError(err as ApiError); setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Merge gaps">
      <p className="text-sm text-muted">The target keeps all evidence from the others. Merged gaps stay visible under Closed & rejected with their history.</p>
      <fieldset className="mt-4 space-y-2"><legend className="mb-1 text-[13px] font-medium">Merge into</legend>
        {gaps.map((g) => <label key={g.id} className="flex items-start gap-2 text-sm"><input type="radio" name="target" checked={target === g.id} onChange={() => setTarget(g.id)} className="mt-1" /><span><span className="font-mono text-[12px] text-muted">{g.code}</span> {g.title}</span></label>)}
      </fieldset>
      <div className="mt-4"><ErrorState error={error} /></div>
      <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Merge {sources.length} gap{sources.length === 1 ? '' : 's'}</Button></div>
    </Modal>
  );
}
