/**
 * Semantics of the data layer. Run against every backend (in memory, PostgreSQL) so they give the
 * same answers: tests/db.test.ts and tests/db-postgres.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, deleteProjectData, increment, keyOf, PreconditionError } from '@/lib/server/db';

export function dbSuite(reset: () => void | Promise<void>) {
  beforeEach(() => reset());

  describe('queries', () => {
    beforeEach(async () => {
      await db.set('papers', 'a', { project_id: 'p1', ref: 'R1', relevance: 0.9, screening: 'included', screen_actor: null });
      await db.set('papers', 'b', { project_id: 'p1', ref: 'R2', relevance: null, screening: 'pending', screen_actor: 'engine' });
      await db.set('papers', 'c', { project_id: 'p1', ref: 'R3', relevance: 0.2, screening: 'included', screen_actor: 'user' });
      await db.set('papers', 'd', { project_id: 'p2', ref: 'R1', relevance: 0.5, screening: 'excluded' });
    });

    it('treats a missing field and null alike', async () => {
      await db.set('notes', 'x', { project_id: 'p1' });
      await db.set('notes', 'y', { project_id: 'p1', owner: null });
      await db.set('notes', 'z', { project_id: 'p1', owner: 'u' });
      expect((await db.find('notes', { owner: null })).map((r) => r.id).sort()).toEqual(['x', 'y']);
      expect((await db.find('notes', [['owner', '!=', null]])).map((r) => r.id)).toEqual(['z']);
    });

    it('applies schema defaults on create and set', async () => {
      const paper = await db.get<Record<string, unknown>>('papers', 'd');
      expect(paper).toMatchObject({ id: 'd', fulltext_status: 'none', tags_json: '[]', is_retracted: 0 });
    });

    it('supports equality, in, != and range filters', async () => {
      expect(await db.count('papers', { project_id: 'p1' })).toBe(3);
      expect(await db.count('papers', { project_id: 'p1', screening: 'included' })).toBe(2);
      expect((await db.find('papers', { screening: ['pending', 'excluded'] })).map((r) => r.id).sort()).toEqual(['b', 'd']);
      expect((await db.find('papers', [['project_id', '==', 'p1'], ['screen_actor', 'in', [null, 'engine']]])).map((r) => r.id).sort()).toEqual(['a', 'b']);
      expect((await db.find('papers', [['relevance', '>', 0.3]])).map((r) => r.id).sort()).toEqual(['a', 'd']);
      // Like SQL, a range comparison never matches NULL.
      expect((await db.find('papers', [['relevance', '<', 1]])).map((r) => r.id)).not.toContain('b');
      expect(await db.find('papers', { id: [] })).toEqual([]);
      expect(await db.count('papers', { id: [] })).toBe(0);
    });

    it('orders with NULLs first ascending and last descending, then offsets and limits', async () => {
      const desc = await db.find<{ id: string }>('papers', { project_id: 'p1' }, { orderBy: [['relevance', 'desc'], 'ref'] });
      expect(desc.map((r) => r.id)).toEqual(['a', 'c', 'b']);
      const asc = await db.find<{ id: string }>('papers', { project_id: 'p1' }, { orderBy: ['relevance'] });
      expect(asc.map((r) => r.id)).toEqual(['b', 'c', 'a']);
      const page = await db.find<{ id: string }>('papers', { project_id: 'p1' }, { orderBy: ['ref'], offset: 1, limit: 1 });
      expect(page.map((r) => r.id)).toEqual(['b']);
      expect((await db.first<{ id: string }>('papers', { project_id: 'p1' }, { orderBy: [['ref', 'desc']] }))?.id).toBe('c');
    });

    it('returns copies, not live references', async () => {
      const row = (await db.get<Record<string, unknown>>('papers', 'a'))!;
      row.ref = 'mutated';
      expect((await db.get<{ ref: string }>('papers', 'a'))!.ref).toBe('R1');
    });

    it('fetches many ids, skipping missing ones', async () => {
      expect((await db.getMany<{ id: string }>('papers', ['a', 'missing', 'c', 'a'])).map((r) => r.id).sort()).toEqual(['a', 'c']);
      expect(await db.getMany('papers', [])).toEqual([]);
    });
  });

  describe('writes', () => {
    it('create is insert-if-absent', async () => {
      expect(await db.create('paper_keys', keyOf('p1', 'doi:1'), { project_id: 'p1', paper_id: 'first' })).toBe(true);
      expect(await db.create('paper_keys', keyOf('p1', 'doi:1'), { project_id: 'p1', paper_id: 'second' })).toBe(false);
      expect((await db.get<{ paper_id: string }>('paper_keys', keyOf('p1', 'doi:1')))!.paper_id).toBe('first');
    });

    it('update patches existing documents only', async () => {
      expect(await db.update('jobs', 'missing', { status: 'running' })).toBe(false);
      expect(await db.get('jobs', 'missing')).toBeUndefined();
      await db.set('jobs', 'j', { project_id: 'p', status: 'queued', message: 'Waiting' });
      expect(await db.update('jobs', 'j', { status: 'running', message: undefined })).toBe(true);
      expect(await db.get('jobs', 'j')).toMatchObject({ status: 'running', message: 'Waiting', attempts: 0 });
    });

    it('increments atomically, starting from zero', async () => {
      await db.set('counters', 'c', { n: 1 });
      await db.update('counters', 'c', { n: increment(2) });
      await db.set('counters', 'c', { m: increment(5) }, { merge: true });
      expect(await db.get('counters', 'c')).toMatchObject({ n: 3, m: 5 });
      await db.set('counters', 'fresh', { n: increment(4) });
      expect(await db.get('counters', 'fresh')).toMatchObject({ n: 4 });
    });

    it('merge keeps other fields; a full set replaces them', async () => {
      await db.set('things', 't', { a: 1, b: 2 });
      await db.set('things', 't', { b: 3 }, { merge: true });
      expect(await db.get('things', 't')).toEqual({ id: 't', a: 1, b: 3 });
      await db.set('things', 't', { c: 4 });
      expect(await db.get('things', 't')).toEqual({ id: 't', c: 4 });
    });

    it('updateWhere and removeWhere act on every match', async () => {
      for (const id of ['1', '2', '3']) await db.set('cells', id, { project_id: id === '3' ? 'other' : 'p', status: 'done' });
      expect(await db.updateWhere('cells', { project_id: 'p' }, { status: 'not_extracted' })).toBe(2);
      expect(await db.count('cells', { status: 'not_extracted' })).toBe(2);
      expect(await db.removeWhere('cells', { project_id: 'p' })).toBe(2);
      expect((await db.find<{ id: string }>('cells')).map((r) => r.id)).toEqual(['3']);
    });

    it('batch is all-or-nothing on a failed precondition', async () => {
      await db.set('things', 'exists', { a: 1 });
      await expect(
        db.batch([
          { op: 'set', collection: 'things', id: 'new', data: { a: 2 } },
          { op: 'create', collection: 'things', id: 'exists', data: { a: 3 } },
        ]),
      ).rejects.toBeInstanceOf(PreconditionError);
      expect(await db.get('things', 'new')).toBeUndefined();
    });
  });

  describe('transactions', () => {
    it('commits reads-then-writes and serializes concurrent claims', async () => {
      await db.set('jobs', 'j', { project_id: 'p', status: 'queued' });
      const claim = () =>
        db.transaction(async (t) => {
          const job = await t.get<{ status: string }>('jobs', 'j');
          if (job?.status !== 'queued') return false;
          t.update('jobs', 'j', { status: 'running', attempts: increment() });
          return true;
        });
      const results = await Promise.all([claim(), claim(), claim()]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await db.get('jobs', 'j')).toMatchObject({ status: 'running', attempts: 1 });
    });

    it('discards every write when the function throws', async () => {
      await expect(
        db.transaction(async (t) => {
          t.set('things', 'a', { v: 1 });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await db.get('things', 'a')).toBeUndefined();
    });

    it('fails the transaction when a create collides', async () => {
      await db.set('things', 'a', { v: 1 });
      await expect(db.transaction(async (t) => t.create('things', 'a', { v: 2 }))).rejects.toBeInstanceOf(PreconditionError);
      expect(await db.get('things', 'a')).toMatchObject({ v: 1 });
    });
  });

  describe('cascades and ids', () => {
    it('deleteProjectData removes the project and every dependant, leaving other projects intact', async () => {
      await db.set('projects', 'p', { title: 'Mine' });
      await db.set('projects', 'q', { title: 'Other' });
      for (const collection of ['papers', 'gaps', 'gap_evidence', 'job_events', 'job_stages', 'monitor_events', 'cells'])
        for (const project of ['p', 'q']) await db.set(collection, `${collection}-${project}`, { project_id: project });
      await deleteProjectData('p');
      expect(await db.get('projects', 'p')).toBeUndefined();
      expect(await db.get('projects', 'q')).toBeTruthy();
      for (const collection of ['papers', 'gaps', 'gap_evidence', 'job_events', 'job_stages', 'monitor_events', 'cells']) {
        expect(await db.count(collection, { project_id: 'p' })).toBe(0);
        expect(await db.count(collection, { project_id: 'q' })).toBe(1);
      }
    });

    // Known defect: encodeURIComponent leaves '~' unescaped, so a part containing the separator collides.
    it('keyOf keeps parts containing the separator distinct', () => {
      expect(keyOf('a~b', 'c')).not.toBe(keyOf('a', 'b~c'));
    });

    it('keyOf yields stable, path-safe document ids', () => {
      expect(keyOf('p1', 'doi:10.1/x')).toBe(keyOf('p1', 'doi:10.1/x'));
      expect(keyOf('p1', 'doi:10.1/x')).not.toContain('/');
      expect(keyOf('..')).not.toBe('..');
      const long = keyOf('x'.repeat(5000));
      expect(long.length).toBeLessThan(800);
      expect(long).not.toBe(keyOf('x'.repeat(4999)));
    });
  });
}
