'use client';

import Link from '@/lib/nav/link';
import { useState } from 'react';
import { Check, Clock, Plus, Search, X } from 'lucide-react';
import { api, ApiError, fmtDate, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Loading, Notice, PageHeader, Tabs, inputClass } from '@/components/ui';

type Paper = { id: string; ref: string; title: string; year: number | null; venue: string | null; providers: string[]; relevance: number | null; screening: 'pending' | 'included' | 'excluded'; screen_reason: string | null; screen_actor: string | null; is_retracted: boolean; isNew?: boolean; url: string | null };
type Run = { provider: string; count: number; status: 'ok' | 'failed'; error?: string };
type SearchRow = { id: string; purpose: string; query: string; provider: string; found: number; new_papers: number; status: string; error: string | null; created_at: string };
const PAGE = 25;

function ScreenButtons({ paper, onDone, projectId }: { paper: Paper; onDone: () => void; projectId: string }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const set = async (screening: Paper['screening']) => {
    const reason = screening === 'pending' ? 'Returned to the queue by you' : window.prompt(`Reason for ${screening === 'included' ? 'including' : 'excluding'} ${paper.ref} (optional)`) ?? undefined;
    if (reason === undefined && screening !== 'pending') return;
    setBusy(screening); setError(null);
    try { await api(`/api/projects/${projectId}/papers/${paper.id}`, { method: 'PATCH', json: { screening, reason: reason || undefined } }); onDone(); }
    catch (e) { setError((e as ApiError).message); }
    finally { setBusy(''); }
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {paper.screening !== 'included' && <Button size="sm" onClick={() => set('included')} loading={busy === 'included'} icon={<Check className="size-3.5" />}>Include</Button>}
      {paper.screening !== 'excluded' && <Button size="sm" variant="danger" onClick={() => set('excluded')} loading={busy === 'excluded'} icon={<X className="size-3.5" />}>Exclude</Button>}
      {paper.screening !== 'pending' && <Button size="sm" variant="ghost" onClick={() => set('pending')} loading={busy === 'pending'} icon={<Clock className="size-3.5" />}>Pending</Button>}
      {error && <span role="alert" className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}

function PaperRow({ paper, projectId, owner, onChange }: { paper: Paper; projectId: string; owner: boolean; onChange: () => void }) {
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[12px] text-muted">{paper.ref}</span>
          <Badge tone={paper.screening === 'included' ? 'blue' : paper.screening === 'excluded' ? 'closed' : 'neutral'}>{paper.screening}</Badge>
          {paper.isNew && <Badge tone="violet">New</Badge>}
          {paper.is_retracted && <Badge tone="danger">Retracted</Badge>}
          {paper.relevance !== null && <span className="text-[12px] text-muted">Relevance {Math.round(paper.relevance * 100)}%</span>}
        </div>
        <Link href={`/app/project/${projectId}/literature/${paper.id}`} className="mt-1 block font-medium hover:text-foreground">{paper.title}</Link>
        <p className="text-[12px] text-muted">{paper.year ?? 'Year not stated'}{paper.venue ? ` · ${paper.venue}` : ''} · {paper.providers.join(', ')}</p>
        {paper.screen_reason && <p className="mt-1 text-[13px]">{paper.screen_reason} <span className="text-muted">({paper.screen_actor === 'user' ? 'your decision' : 'engine'})</span></p>}
      </div>
      {owner && <ScreenButtons paper={paper} projectId={projectId} onDone={onChange} />}
    </li>
  );
}

export default function DiscoveryPage() {
  const { data, reload: reloadProject } = useProject();
  const { project } = data;
  const owner = data.access === 'owner';
  const [tab, setTab] = useState<'pending' | 'included' | 'excluded' | 'all'>('pending');
  const [offset, setOffset] = useState(0);
  const queue = useApi<{ total: number; papers: Paper[] }>(`/api/projects/${project.id}/papers?screening=${tab}&limit=${PAGE}&offset=${offset}`);
  const history = useApi<{ searches: SearchRow[] }>(`/api/projects/${project.id}/searches`);

  const [form, setForm] = useState({ query: '', papers: true, medical: false, preprints: false, fromYear: '', toYear: '', openAccess: false });
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<{ papers: Paper[]; runs: Run[]; added: number } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [doi, setDoi] = useState('');
  const [doiBusy, setDoiBusy] = useState(false);
  const [doiMsg, setDoiMsg] = useState<string | null>(null);

  const refresh = () => { void queue.reload(); void history.reload(); reloadProject(); };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true); setError(null);
    try {
      const groups = (['papers', 'medical', 'preprints'] as const).filter((g) => form[g]);
      const r = await api<{ papers: Paper[]; runs: Run[]; added: number }>(`/api/projects/${project.id}/searches`, {
        method: 'POST', json: { query: form.query, groups: groups.length ? groups : ['papers'], fromYear: form.fromYear ? Number(form.fromYear) : undefined, toYear: form.toYear ? Number(form.toYear) : undefined, openAccess: form.openAccess || undefined },
      });
      setResult(r);
      refresh();
    } catch (e2) { setError(e2 as ApiError); }
    finally { setSearching(false); }
  };

  const addDoi = async (e: React.FormEvent) => {
    e.preventDefault();
    setDoiBusy(true); setDoiMsg(null);
    try {
      const r = await api<{ paper: Paper; isNew: boolean }>(`/api/projects/${project.id}/papers`, { method: 'POST', json: { doi } });
      setDoiMsg(r.isNew ? `Added ${r.paper.ref}: ${r.paper.title}. It is in the pending queue.` : `Already in this project as ${r.paper.ref}.`);
      setDoi('');
      refresh();
    } catch (e2) { setDoiMsg((e2 as ApiError).message); }
    finally { setDoiBusy(false); }
  };

  return (
    <>
      <PageHeader title="Discovery" subtitle="Search, add and screen papers. Every decision keeps its reason and who made it." />
      {owner ? (
        <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
          <Card>
            <CardHeader title="Search papers" subtitle="Results join this project’s screening queue with their provenance." />
            <form onSubmit={search} className="space-y-4 p-5">
              <Field label="Query" id="q"><input id="q" required minLength={2} maxLength={250} className={inputClass} value={form.query} onChange={(e) => setForm({ ...form, query: e.target.value })} placeholder="Keywords, e.g. generative AI feedback writing" /></Field>
              <fieldset className="flex flex-wrap gap-4 text-sm">
                <legend className="mb-1 text-[13px] font-medium">Sources</legend>
                {(['papers', 'medical', 'preprints'] as const).map((g) => (
                  <label key={g} className="flex min-h-10 items-center gap-2"><input type="checkbox" className="size-4" checked={form[g]} onChange={(e) => setForm({ ...form, [g]: e.target.checked })} />{g === 'papers' ? 'All disciplines' : g === 'medical' ? 'Biomedical' : 'Preprints'}</label>
                ))}
                <label className="flex min-h-10 items-center gap-2"><input type="checkbox" className="size-4" checked={form.openAccess} onChange={(e) => setForm({ ...form, openAccess: e.target.checked })} />Open access only</label>
              </fieldset>
              <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                <Field label="From year" id="fy"><input id="fy" type="number" className={inputClass} value={form.fromYear} onChange={(e) => setForm({ ...form, fromYear: e.target.value })} /></Field>
                <Field label="To year" id="ty"><input id="ty" type="number" className={inputClass} value={form.toYear} onChange={(e) => setForm({ ...form, toYear: e.target.value })} /></Field>
              </div>
              <Button type="submit" variant="primary" loading={searching} icon={<Search className="size-4" />}>Search</Button>
              <ErrorState error={error} />
            </form>
            {result && (
              <div className="border-t border-line">
                <div className="flex flex-wrap gap-2 px-5 py-3 text-[13px]">
                  <span className="font-medium">{result.papers.length} results, {result.added} new.</span>
                  {result.runs.map((r, i) => <Badge key={`${r.provider}-${i}`} tone={r.status === 'ok' ? 'neutral' : 'danger'} title={r.error}>{r.provider}: {r.status === 'ok' ? `${r.count} results` : `failed (${r.error ?? 'error'})`}</Badge>)}
                </div>
                {result.papers.length === 0 ? <p className="px-5 pb-4 text-sm text-muted">No results. Try different or broader words.</p> : (
                  <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">{result.papers.map((p) => <PaperRow key={p.id} paper={p} projectId={project.id} owner onChange={refresh} />)}</ul>
                )}
              </div>
            )}
          </Card>
          <Card>
            <CardHeader title="Add a paper by DOI" />
            <form onSubmit={addDoi} className="space-y-3 p-5">
              <Field label="DOI" id="doi" hint="Metadata from Semantic Scholar, or Crossref when not indexed there."><input id="doi" required className={inputClass} value={doi} onChange={(e) => setDoi(e.target.value)} placeholder="10.1234/abcd.5678" /></Field>
              <Button type="submit" loading={doiBusy} icon={<Plus className="size-4" />}>Add paper</Button>
              {doiMsg && <p role="status" className="text-sm">{doiMsg}</p>}
            </form>
          </Card>
        </div>
      ) : <Notice tone="warn">Read-only preview. Sign in to search and screen.</Notice>}

      <Card className="mt-6">
        <CardHeader title="Screening queue" subtitle={queue.data ? `${queue.data.total} ${tab === 'all' ? 'papers' : tab}` : undefined} />
        <div className="px-3"><Tabs label="Screening status" value={tab} onChange={(t) => { setTab(t); setOffset(0); }} tabs={[{ id: 'pending', label: 'Pending' }, { id: 'included', label: 'Included' }, { id: 'excluded', label: 'Excluded' }, { id: 'all', label: 'All' }]} /></div>
        {queue.error && <div className="p-5"><ErrorState error={queue.error} retry={queue.reload} /></div>}
        {queue.loading && !queue.data ? <div className="p-5"><Loading /></div> : queue.data?.papers.length === 0 ? (
          <EmptyState title={tab === 'pending' ? 'Nothing waiting for screening' : `No ${tab} papers`}>{tab === 'pending' ? 'Papers without an abstract and new search results appear here.' : 'Run discovery or search above.'}</EmptyState>
        ) : (
          <ul className="divide-y divide-line">{queue.data?.papers.map((p) => <PaperRow key={p.id} paper={p} projectId={project.id} owner={owner} onChange={refresh} />)}</ul>
        )}
        {queue.data && queue.data.total > PAGE && (
          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-sm">
            <span className="text-muted">{offset + 1}–{Math.min(offset + PAGE, queue.data.total)} of {queue.data.total}</span>
            <div className="flex gap-2"><Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button><Button size="sm" disabled={offset + PAGE >= queue.data.total} onClick={() => setOffset(offset + PAGE)}>Next</Button></div>
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <CardHeader title="Search history" subtitle="Every query, source, result count and failure, including challenge and monitoring searches." />
        {history.error && <div className="p-5"><ErrorState error={history.error} retry={history.reload} /></div>}
        {!history.data ? <div className="p-5"><Loading rows={2} /></div> : history.data.searches.length === 0 ? <EmptyState title="No searches yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-line bg-background text-left text-[12px] text-muted"><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Purpose</th><th className="px-4 py-2 font-medium">Query</th><th className="px-4 py-2 font-medium">Source</th><th className="px-4 py-2 text-right font-medium">Found</th><th className="px-4 py-2 text-right font-medium">New</th><th className="px-4 py-2 font-medium">Status</th></tr></thead>
              <tbody>
                {history.data.searches.slice(0, 200).map((s) => (
                  <tr key={s.id} className="border-b border-line last:border-0">
                    <td className="whitespace-nowrap px-4 py-2 text-muted">{fmtDate(s.created_at)}</td>
                    <td className="px-4 py-2">{s.purpose}</td>
                    <td className="max-w-[320px] px-4 py-2">{s.query}</td>
                    <td className="px-4 py-2 text-muted">{s.provider}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{s.found}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{s.new_papers}</td>
                    <td className="px-4 py-2">{s.status === 'ok' ? <Badge>Completed</Badge> : <Badge tone="danger" title={s.error ?? undefined}>Failed{s.error ? `: ${s.error.slice(0, 60)}` : ''}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
