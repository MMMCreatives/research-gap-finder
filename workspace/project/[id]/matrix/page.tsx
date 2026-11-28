'use client';

import Link from '@/lib/nav/link';
import { useMemo, useState } from 'react';
import { Download, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api, ApiError, timeAgo, useApi } from '@/lib/client/api';
import { useProject } from '@/components/app/ProjectShell';
import { useMe } from '@/components/app/AppShell';
import { JobProgress } from '@/components/research/JobProgress';
import { planOf } from '@/lib/plans';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Inspector, Loading, Modal, Notice, PageHeader, inputClass, cx } from '@/components/ui';
import { HostedBadge } from '@/components/Hosted';

type Column = { key: string; label: string; instruction: string; builtin: boolean };
type Paper = { id: string; ref: string; title: string; year: number | null; fulltext_status: string };
type Cell = { id: string; paper_id: string; column_key: string; value: string | null; quote: string | null; section: string | null; basis: string; status: string; origin: string; edited: boolean; history: { value: string | null; status: string; origin: string; at: string }[]; updated_at: string };
type MatrixData = { columns: Column[]; total: number; papers: Paper[]; cells: Cell[] };

const PAGE = 25;
const STATUS_TEXT: Record<string, string> = { not_reported: 'Not reported', unverifiable: 'Unverifiable — no verbatim passage', not_extracted: 'Not extracted', error: 'Error' };

export default function MatrixPage() {
  const { data: project } = useProject();
  const { me } = useMe();
  const id = project.project.id;
  const owner = project.access === 'owner';
  const plan = planOf(me?.user?.plan);
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useApi<MatrixData>(`/api/projects/${id}/matrix?limit=${PAGE}&offset=${offset}`);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<{ paper: Paper; column: Column } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [adding, setAdding] = useState(false);
  const [newCol, setNewCol] = useState({ label: '', instruction: '' });
  const [pilotKey, setPilotKey] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [editValue, setEditValue] = useState('');

  const cellMap = useMemo(() => new Map((data?.cells ?? []).map((c) => [`${c.paper_id}:${c.column_key}`, c])), [data]);
  const customCount = data?.columns.filter((c) => !c.builtin).length ?? 0;

  const post = async (json: Record<string, unknown>, label: string, idempotent = false) => {
    setBusy(label); setActionError(null);
    try { return await api<any>(`/api/projects/${id}/matrix`, { method: 'POST', json, idempotent }); }
    catch (e) { setActionError(e as ApiError); return null; }
    finally { setBusy(''); }
  };
  const extract = async (paperIds: string[], columnKeys?: string[], force = false) => {
    if (!paperIds.length) return;
    const r = await post({ action: 'extract', paperIds, columnKeys, force }, 'extract', true);
    if (r?.job) setJobId(r.job.id);
  };
  const addColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await post({ action: 'add_column', label: newCol.label, instruction: newCol.instruction }, 'add');
    if (r?.column) { setPilotKey(r.column.key); setNewCol({ label: '', instruction: '' }); setAdding(false); void reload(); }
  };
  const removeColumn = async (column: Column) => {
    if (!window.confirm(`Remove the column "${column.label}" and its extracted values?`)) return;
    if (await post({ action: 'remove_column', key: column.key }, `rm-${column.key}`)) void reload();
  };
  const openCell = (paper: Paper, column: Column) => {
    setOpen({ paper, column });
    const c = cellMap.get(`${paper.id}:${column.key}`);
    setEditValue(c?.status === 'done' ? c.value ?? '' : '');
  };
  const saveCell = async () => {
    if (!open) return;
    if (await post({ action: 'edit_cell', paperId: open.paper.id, key: open.column.key, value: editValue.trim() || null }, 'edit')) void reload();
  };
  const revertCell = async () => {
    if (!open) return;
    if (await post({ action: 'revert_cell', paperId: open.paper.id, key: open.column.key }, 'revert')) { void reload(); setOpen(null); }
  };
  const toggle = (pid: string) => setSelected((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const openCellData = open ? cellMap.get(`${open.paper.id}:${open.column.key}`) : undefined;

  return (
    <>
      <PageHeader title="Evidence matrix" subtitle="Papers as rows, fields as columns. Every value links to the exact passage it came from; missing values stay visible as missing."
        actions={
          <>
            <a href={`/api/projects/${id}/export?type=matrix_csv`} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold hover:border-line-strong hover:bg-hover"><Download className="size-4" aria-hidden />Export CSV</a>
            {owner && <span className="flex items-center gap-2"><Button disabled title="Custom columns are part of the hosted edition" icon={<Plus className="size-4" />}>Add column</Button><HostedBadge /></span>}
            {owner && data && <Button variant="primary" loading={busy === 'extract'} icon={<Sparkles className="size-4" />}
              onClick={() => extract(selected.size ? [...selected] : data.papers.map((p) => p.id))}>{selected.size ? `Extract ${selected.size} selected` : 'Extract all on this page'}</Button>}
          </>
        } />
      <ErrorState error={actionError} />
      {!project.ai && <div className="mb-4"><Notice tone="warn">AI is not configured: extraction is rule-based and only fills design, sample, limitations and future research when the text states them literally.</Notice></div>}
      {pilotKey && data && (
        <div className="mb-4"><Notice title="New column added">Run a pilot on five papers first and check the values against their passages before extending it to the rest.
          <div className="mt-2 flex gap-2"><Button size="sm" variant="primary" loading={busy === 'extract'} onClick={() => { void extract(data.papers.slice(0, 5).map((p) => p.id), [pilotKey]); setPilotKey(null); }}>Pilot on 5 papers</Button><Button size="sm" variant="ghost" onClick={() => setPilotKey(null)}>Later</Button></div>
        </Notice></div>
      )}
      {jobId && <div className="mb-4"><JobProgress jobId={jobId} compact onDone={() => { void reload(); }} /></div>}
      <ErrorState error={error} retry={reload} />
      {loading && !data ? <Loading /> : !data || data.papers.length === 0 ? (
        <Card><EmptyState title="No included papers yet">Include papers in <Link href={`/app/project/${id}/discovery`} className="text-brand">Discovery</Link> or run discovery to fill the matrix.</EmptyState></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line bg-background text-left">
                  <th scope="col" className="sticky left-0 z-10 min-w-[260px] bg-background px-3 py-2 font-medium">
                    {owner && <input type="checkbox" className="mr-2 size-4 align-middle" aria-label="Select all papers on this page" checked={selected.size === data.papers.length} onChange={(e) => setSelected(e.target.checked ? new Set(data.papers.map((p) => p.id)) : new Set())} />}
                    Paper
                  </th>
                  {data.columns.map((c) => (
                    <th key={c.key} scope="col" className="min-w-[200px] px-3 py-2 align-top font-medium" title={c.instruction}>
                      <span className="flex items-start gap-1">{c.label}{!c.builtin && <Badge tone="violet">Custom</Badge>}
                        {owner && !c.builtin && <button onClick={() => removeColumn(c)} className="ml-auto grid size-7 place-items-center rounded text-muted hover:text-danger" aria-label={`Remove column ${c.label}`}><Trash2 className="size-3.5" /></button>}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.papers.map((p) => (
                  <tr key={p.id} className="border-b border-line align-top last:border-0">
                    <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal">
                      <div className="flex gap-2">
                        {owner && <input type="checkbox" className="mt-0.5 size-4" aria-label={`Select ${p.ref}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} />}
                        <div><Link href={`/app/project/${id}/literature/${p.id}`} className="font-mono text-[12px] text-brand">{p.ref}</Link>
                          <p className="line-clamp-2 font-medium">{p.title}</p>
                          <p className="text-[11px] text-muted">{p.year ?? 'n.d.'} · {p.fulltext_status === 'read' ? 'Full text' : 'Abstract'}</p></div>
                      </div>
                    </th>
                    {data.columns.map((c) => {
                      const cell = cellMap.get(`${p.id}:${c.key}`);
                      const done = cell?.status === 'done' && cell.value;
                      return (
                        <td key={c.key} className="p-0">
                          <button onClick={() => openCell(p, c)} className={cx('block min-h-12 w-full px-3 py-2 text-left hover:bg-soft', !done && 'text-muted')} aria-label={`${c.label} for ${p.ref}: ${done ? cell!.value : STATUS_TEXT[cell?.status ?? 'not_extracted']}`}>
                            {done ? <span className="line-clamp-3">{cell!.value}</span> : <span className="text-[12px] italic">{STATUS_TEXT[cell?.status ?? 'not_extracted'] ?? cell?.status}</span>}
                            {cell?.edited && <span className="mt-0.5 block text-[11px] text-violet">Edited by you</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total > PAGE && (
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm">
              <span className="text-muted">{offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total} included papers</span>
              <div className="flex gap-2"><Button size="sm" disabled={offset === 0} onClick={() => { setOffset(Math.max(0, offset - PAGE)); setSelected(new Set()); }}>Previous</Button><Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => { setOffset(offset + PAGE); setSelected(new Set()); }}>Next</Button></div>
            </div>
          )}
        </Card>
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a custom column">
        <form onSubmit={addColumn} className="space-y-4">
          <p className="text-sm text-muted">{plan.name} plan: {customCount} of {plan.matrixColumns} custom columns used.</p>
          <Field label="Column name" id="col-label"><input id="col-label" required minLength={2} maxLength={60} className={inputClass} value={newCol.label} onChange={(e) => setNewCol({ ...newCol, label: e.target.value })} placeholder="e.g. Theoretical framework" /></Field>
          <Field label="What to extract" id="col-ins" hint="Be specific. The value must be supported by a verbatim passage or it will not be kept."><textarea id="col-ins" required minLength={5} maxLength={400} rows={3} className={inputClass} value={newCol.instruction} onChange={(e) => setNewCol({ ...newCol, instruction: e.target.value })} placeholder="e.g. The theory or framework the authors use, as named in the text." /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy === 'add'} disabled={customCount >= plan.matrixColumns}>Add column</Button></div>
        </form>
      </Modal>

      <Inspector open={Boolean(open)} onClose={() => setOpen(null)} title={open ? `${open.column.label} · ${open.paper.ref}` : ''}>
        {open && (
          <div className="space-y-4 text-sm">
            <p className="font-medium">{open.paper.title}</p>
            <div><p className="text-[12px] text-muted">Value</p><p className="mt-1">{openCellData?.status === 'done' && openCellData.value ? openCellData.value : <span className="italic text-muted">{STATUS_TEXT[openCellData?.status ?? 'not_extracted'] ?? openCellData?.status}</span>}</p></div>
            <div><p className="text-[12px] text-muted">Exact source passage</p>
              {openCellData?.quote ? <blockquote className="mt-1 border-l-2 border-brand/40 pl-3 leading-relaxed">“{openCellData.quote}”</blockquote> : <p className="mt-1 text-muted">No passage{openCellData?.status === 'unverifiable' ? ': the extracted answer could not be found word for word in the text, so it is not shown.' : '.'}</p>}
            </div>
            {openCellData && <div className="flex flex-wrap gap-2"><Badge>{openCellData.basis === 'full_text' ? 'Full text' : openCellData.basis === 'user' ? 'Entered by you' : 'Abstract'}{openCellData.section ? ` · ${openCellData.section}` : ''}</Badge><Badge>{openCellData.origin === 'ai' ? 'AI, quote verified' : openCellData.origin === 'rule' ? 'Rule-based' : 'You'}</Badge><span className="text-[12px] text-muted">Updated {timeAgo(openCellData.updated_at)}</span></div>}
            <p className="text-[12px] text-muted">Instruction: {open.column.instruction}</p>
            {owner && (
              <div className="space-y-2 border-t border-line pt-4">
                <Field label="Correct the value" id="cell-edit" hint="Your correction is kept; re-extraction never overwrites it."><textarea id="cell-edit" rows={3} className={inputClass} value={editValue} onChange={(e) => setEditValue(e.target.value)} maxLength={2000} /></Field>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" size="sm" onClick={saveCell} loading={busy === 'edit'}>Save correction</Button>
                  {openCellData?.edited && <Button size="sm" onClick={revertCell} loading={busy === 'revert'}>Revert to engine</Button>}
                  <Button size="sm" variant="ghost" loading={busy === 'extract'} onClick={() => extract([open.paper.id], [open.column.key], true)}>Re-extract this cell</Button>
                </div>
              </div>
            )}
            {openCellData && openCellData.history.length > 0 && (
              <div className="border-t border-line pt-4"><p className="text-[12px] font-medium text-muted">History</p>
                <ol className="mt-1 space-y-1 text-[12px]">{[...openCellData.history].reverse().map((h, i) => <li key={i}>{timeAgo(h.at)} · {h.origin} · {h.status === 'done' ? h.value : STATUS_TEXT[h.status] ?? h.status}</li>)}</ol>
              </div>
            )}
          </div>
        )}
      </Inspector>
    </>
  );
}
