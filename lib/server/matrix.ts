/**
 * Evidence matrix storage and coverage. Papers are rows, columns are fields. A cell a user edited is
 * never overwritten by re-extraction; previous values are kept in the cell's history.
 */
import 'server-only';
import {
  DEFAULT_COLUMNS,
  SCHEMA_VERSION,
  type CellResult,
  type ColumnDef,
} from '@/lib/research/extraction';
import { planOf } from '@/lib/plans';
import { db, json, keyOf, newId, now, type Write } from './db';
import { HttpError } from './http';

export type Cell = {
  id: string;
  paper_id: string;
  column_key: string;
  value: string | null;
  quote: string | null;
  section: string | null;
  basis: string;
  status: string;
  origin: string;
  schema_version: number;
  edited: boolean;
  history: {
    value: string | null;
    status: string;
    origin: string;
    at: string;
  }[];
  updated_at: string;
};

type ColumnRow = { id: string; project_id: string; key: string; label: string; instruction: string; builtin: number; position: number };
const columnId = (projectId: string, key: string) => keyOf(projectId, key);
const cellId = (paperId: string, key: string) => keyOf(paperId, key);

export async function ensureColumns(projectId: string): Promise<ColumnDef[]> {
  if (!(await db.first('matrix_columns', { project_id: projectId }, { select: ['id'] }))) {
    await Promise.all(
      DEFAULT_COLUMNS.map((column, position) =>
        db.create('matrix_columns', columnId(projectId, column.key), {
          project_id: projectId,
          key: column.key,
          label: column.label,
          instruction: column.instruction,
          builtin: 1,
          position,
          created_at: now(),
        }),
      ),
    );
  }
  return listColumns(projectId);
}

export const listColumns = async (projectId: string): Promise<ColumnDef[]> =>
  (await db.find<ColumnRow>('matrix_columns', { project_id: projectId }, { orderBy: ['position'] })).map((c) => ({
    key: c.key,
    label: c.label,
    instruction: c.instruction,
    builtin: Boolean(c.builtin),
  }));

export async function addColumn(
  projectId: string,
  plan: string,
  label: string,
  instruction: string,
): Promise<ColumnDef> {
  await ensureColumns(projectId);
  const columns = await db.find<ColumnRow>('matrix_columns', { project_id: projectId });
  const custom = columns.filter((c) => !c.builtin).length;
  const limit = planOf(plan).matrixColumns;
  if (custom >= limit)
    throw new HttpError(
      402,
      `The ${planOf(plan).name} plan allows ${limit} custom matrix columns.`,
      'quota',
    );
  const key = `c_${
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 24) || 'col'
  }_${newId().slice(0, 4)}`;
  const position = Math.max(0, ...columns.map((c) => Number(c.position ?? 0))) + 1;
  await db.set('matrix_columns', columnId(projectId, key), {
    project_id: projectId,
    key,
    label: label.trim().slice(0, 60),
    instruction: instruction.trim().slice(0, 400),
    builtin: 0,
    position,
    created_at: now(),
  });
  return { key, label, instruction, builtin: false };
}

export async function removeColumn(projectId: string, key: string) {
  const column = await db.get<ColumnRow>('matrix_columns', columnId(projectId, key));
  if (!column) throw new HttpError(404, 'Column not found.');
  if (column.builtin)
    throw new HttpError(400, 'Built-in columns cannot be removed.');
  await db.remove('matrix_columns', columnId(projectId, key));
  await db.removeWhere('cells', { project_id: projectId, column_key: key });
}

const toCell = (row: Record<string, any>): Cell =>
  ({
    ...row,
    edited: Boolean(row.edited),
    history: json(row.history_json, []),
  }) as unknown as Cell;

const historyOf = (existing: Record<string, any> | undefined) =>
  existing
    ? [
        ...json<Cell['history']>(existing.history_json, []),
        {
          value: existing.value,
          status: existing.status,
          origin: existing.origin,
          at: existing.updated_at,
        },
      ].slice(-10)
    : [];

/** Stores engine results; skips cells a user edited. */
export async function saveCells(
  projectId: string,
  paperId: string,
  results: (CellResult & { section?: string | null })[],
  basis: string,
) {
  const ids = results.map((r) => cellId(paperId, r.key));
  const current = new Map(
    (await db.getMany<Record<string, any>>('cells', ids)).map((row) => [row.id as string, row]),
  );
  const writes: Write[] = [];
  for (const result of results) {
    const id = cellId(paperId, result.key);
    const existing = current.get(id);
    if (existing?.edited) continue;
    writes.push({
      op: 'set',
      collection: 'cells',
      id,
      data: {
        project_id: projectId,
        paper_id: paperId,
        column_key: result.key,
        value: result.value,
        quote: result.quote,
        section: result.section ?? null,
        basis,
        status: result.status,
        origin: result.origin,
        schema_version: SCHEMA_VERSION,
        edited: 0,
        history_json: JSON.stringify(historyOf(existing)),
        updated_at: now(),
      },
    });
  }
  if (writes.length) await db.batch(writes);
}

/** A user's correction. Keeps the engine value in history; the quote stays only if the user keeps it. */
export async function editCell(
  projectId: string,
  paperId: string,
  key: string,
  value: string | null,
) {
  if (!(await db.get('matrix_columns', columnId(projectId, key))))
    throw new HttpError(404, 'Column not found.');
  const id = cellId(paperId, key);
  const existing = await db.get<Record<string, any>>('cells', id);
  const status = value?.trim() ? 'done' : 'not_reported';
  await db.set('cells', id, {
    project_id: projectId,
    paper_id: paperId,
    column_key: key,
    value: value?.trim() || null,
    quote: null,
    section: null,
    basis: 'user',
    status,
    origin: 'user',
    schema_version: SCHEMA_VERSION,
    edited: 1,
    history_json: JSON.stringify(historyOf(existing)),
    updated_at: now(),
  });
}

/** Clear a user's edit so the next extraction may fill the cell again. */
export async function revertCell(paperId: string, key: string) {
  await db.update('cells', cellId(paperId, key), { edited: 0, status: 'not_extracted' });
}

export async function cellsFor(projectId: string, paperIds?: string[]): Promise<Cell[]> {
  if (paperIds && !paperIds.length) return [];
  const rows = await db.find<Record<string, any>>('cells', { project_id: projectId });
  const wanted = paperIds ? new Set(paperIds) : null;
  return rows.filter((r) => !wanted || wanted.has(r.paper_id)).map(toCell);
}

const norm = (value: string) =>
  value
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[.;,]+$/, '');

export type CoverageCell = {
  row: string;
  column: string;
  count: number;
  papers: string[];
};

/**
 * Coverage of two matrix fields for included papers. Papers whose field was not reported or not
 * extracted are counted in `unknown`, never as zero coverage.
 */
export async function coverage(
  projectId: string,
  rowKey: string,
  columnKey: string,
  maxValues = 12,
) {
  const papers = await db.find<{ id: string; ref: string }>(
    'papers',
    { project_id: projectId, screening: 'included' },
    { select: ['id', 'ref'] },
  );
  const cells = await cellsFor(
    projectId,
    papers.map((p) => p.id),
  );
  const byPaper = new Map<string, Map<string, Cell>>();
  for (const cell of cells) {
    const map = byPaper.get(cell.paper_id) ?? new Map();
    map.set(cell.column_key, cell);
    byPaper.set(cell.paper_id, map);
  }
  const value = (paperId: string, key: string) => {
    const cell = byPaper.get(paperId)?.get(key);
    return cell?.status === 'done' && cell.value
      ? norm(cell.value).slice(0, 60)
      : null;
  };
  const rowCounts = new Map<string, number>(),
    colCounts = new Map<string, number>();
  const unknown = {
    row: [] as string[],
    column: [] as string[],
    both: [] as string[],
  };
  for (const paper of papers) {
    const r = value(paper.id, rowKey),
      c = value(paper.id, columnKey);
    if (r) rowCounts.set(r, (rowCounts.get(r) ?? 0) + 1);
    else unknown.row.push(paper.id);
    if (c) colCounts.set(c, (colCounts.get(c) ?? 0) + 1);
    else unknown.column.push(paper.id);
    if (!r && !c) unknown.both.push(paper.id);
  }
  const top = (counts: Map<string, number>) =>
    [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, maxValues)
      .map(([v]) => v);
  const rows = top(rowCounts),
    columns = top(colCounts);
  const grid: CoverageCell[] = [];
  for (const row of rows)
    for (const column of columns) {
      const ids = papers
        .filter(
          (p) =>
            value(p.id, rowKey) === row && value(p.id, columnKey) === column,
        )
        .map((p) => p.id);
      grid.push({ row, column, count: ids.length, papers: ids });
    }
  return {
    total: papers.length,
    rows,
    columns,
    grid,
    unknown,
    rowTotals: Object.fromEntries(rowCounts),
    columnTotals: Object.fromEntries(colCounts),
  };
}
