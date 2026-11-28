'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Cell, type Paper } from './api';
import { HOSTED_URL } from '@/lib/site';

type Column = { key: string; label: string; instruction: string };

export function MatrixTab({ projectId, version }: { projectId: string; version: number }) {
  const [data, setData] = useState<{ columns: Column[]; papers: Paper[]; cells: Cell[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ paper: string; key: string; value: string } | null>(null);

  const load = useCallback(() => {
    api<{ columns: Column[]; papers: Paper[]; cells: Cell[] }>(`/api/projects/${projectId}/matrix`)
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [projectId]);
  useEffect(load, [load, version]);

  async function save() {
    if (!editing) return;
    try {
      await api(`/api/papers/${editing.paper}/cells`, { method: 'PATCH', json: { key: editing.key, value: editing.value || null } });
      setEditing(null);
      load();
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (error) return <p className="text-sm text-bad">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Loading matrix…</p>;
  if (!data.papers.length) return <p className="card p-6 text-sm text-muted">Include papers and run the project to build the matrix.</p>;
  const cell = new Map(data.cells.map((c) => [`${c.paper_id}:${c.column_key}`, c]));

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        Each value is kept only when its source passage appears verbatim in the paper. Hover a value to see the passage; click to correct it.
        Your corrections are never overwritten.
      </p>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[960px] border-collapse text-sm">
          <thead>
            <tr className="bg-bg text-left">
              <th className="sticky left-0 z-10 w-64 border-b border-line bg-bg p-3 font-medium">Paper</th>
              {data.columns.map((c) => (
                <th key={c.key} title={c.instruction} className="border-b border-line p-3 font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.papers.map((p) => (
              <tr key={p.id} className="align-top">
                <td className="sticky left-0 border-b border-line bg-surface p-3">
                  <p className="line-clamp-3 font-medium">{p.title}</p>
                  <p className="mt-1 text-xs text-muted">{p.year ?? 'n.d.'}</p>
                </td>
                {data.columns.map((col) => {
                  const c = cell.get(`${p.id}:${col.key}`);
                  const isEditing = editing?.paper === p.id && editing.key === col.key;
                  return (
                    <td key={col.key} className="border-b border-line p-3">
                      {isEditing ? (
                        <div className="grid gap-1">
                          <textarea autoFocus className="input min-h-20 text-xs" value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} />
                          <div className="flex gap-1">
                            <button className="btn-primary px-2 py-1 text-xs" onClick={save}>
                              Save
                            </button>
                            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditing(null)}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="w-full text-left"
                          title={c?.quote ? `Source passage (${c.basis.replace('_', ' ')}): "${c.quote}"` : undefined}
                          onClick={() => setEditing({ paper: p.id, key: col.key, value: c?.status === 'done' ? c.value ?? '' : '' })}
                        >
                          <CellValue cell={c} />
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        The basic matrix uses fixed columns. Custom columns, discipline schemas and reusable templates are in the{' '}
        <a href={HOSTED_URL} className="text-brand hover:underline" target="_blank" rel="noreferrer">
          hosted edition
        </a>
        .
      </p>
    </div>
  );
}

function CellValue({ cell }: { cell: Cell | undefined }) {
  if (!cell) return <span className="text-xs text-muted/70">Not extracted</span>;
  if (cell.status === 'done')
    return (
      <span className="line-clamp-4">
        {cell.value}
        {cell.edited && <span className="ml-1 text-xs text-brand">(edited)</span>}
      </span>
    );
  if (cell.status === 'not_reported') return <span className="text-xs text-muted">Not reported</span>;
  if (cell.status === 'unverifiable') return <span className="text-xs text-warn">Unverifiable</span>;
  return <span className="text-xs text-muted/70">Not extracted</span>;
}
