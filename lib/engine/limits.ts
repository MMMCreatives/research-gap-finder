/** Per-run ceilings for the quick (abstract-level) run. Self-hosters can raise them with env vars. */
const num = (name: string, fallback: number, max: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), max) : fallback;
};

export const LIMITS = {
  queries: num('RUN_MAX_QUERIES', 4, 8),
  perQuery: num('RUN_RESULTS_PER_QUERY', 15, 50),
  papers: num('RUN_MAX_PAPERS', 40, 150),
  extract: num('RUN_MAX_EXTRACT', 25, 100),
  gaps: num('RUN_MAX_GAPS', 6, 12),
  checkResults: num('CHECK_RESULTS_PER_QUERY', 6, 20),
  concurrency: num('RUN_CONCURRENCY', 4, 8),
};

/** Runs `work` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
