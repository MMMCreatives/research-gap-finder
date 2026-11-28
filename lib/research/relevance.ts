/**
 * Local relevance signals that need no model: BM25, query-term coverage and a hashed character /
 * word vector cosine, combined with the providers' own rank order (reciprocal rank fusion).
 * Pure and deterministic.
 */

const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}_+\-.]+/gu;
const STOP = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into', 'is', 'of', 'on', 'or',
  'paper', 'papers', 'research', 'study', 'studies', 'the', 'to', 'with',
]);

/** Fusion weights; they sum to 1. */
export const WEIGHTS = { rank: 0.5, bm25: 0.14, vector: 0.1225, coverage: 0.0875, impact: 0.1, abstract: 0.05 } as const;

export function tokens(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').match(TOKEN) ?? [])
    .map((t) => t.replace(/[.\-+]+$/, ''))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** 32-bit FNV-1a: a stable hash for feature slots. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Word tokens plus character trigrams, hashed into a signed sparse vector of unit length. */
export function hashedVector(text: string, dimensions = 512): Map<number, number> {
  const compact = text.toLowerCase().replace(/\s+/g, ' ');
  const features = [...tokens(text)];
  for (let i = 0; i + 3 <= Math.min(compact.length, 602); i++) features.push(compact.slice(i, i + 3));
  const counts = new Map<string, number>();
  for (const f of features) counts.set(f, (counts.get(f) ?? 0) + 1);
  const vector = new Map<number, number>();
  for (const [feature, count] of counts) {
    const h = fnv1a(feature);
    const slot = h % dimensions;
    const sign = (h >>> 16) & 1 ? -1 : 1;
    vector.set(slot, (vector.get(slot) ?? 0) + sign * count);
  }
  const norm = Math.sqrt([...vector.values()].reduce((s, v) => s + v * v, 0));
  if (norm <= 0) return new Map();
  for (const [k, v] of vector) vector.set(k, v / norm);
  return vector;
}

export function cosine(a: Map<number, number>, b: Map<number, number>): number {
  if (!a.size || !b.size) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let score = 0;
  for (const [k, v] of small) score += v * (large.get(k) ?? 0);
  return Math.max(0, Math.min(1, score));
}

export function bm25Scores(query: string, documents: string[], k1 = 1.5, b = 0.75): number[] {
  const terms = tokens(query);
  if (!terms.length || !documents.length) return documents.map(() => 0);
  const docs = documents.map(tokens);
  const avg = docs.reduce((s, d) => s + d.length, 0) / Math.max(1, docs.length);
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  return docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const f = tf.get(term) ?? 0;
      if (!f) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / Math.max(f + k1 * (1 - b + (b * d.length) / Math.max(avg, 1)), 1e-9));
    }
    return score;
  });
}

/** Share of distinct query terms present in the document. */
export function termCoverage(query: string, document: string): number {
  const q = new Set(tokens(query));
  if (!q.size) return 0;
  const d = new Set(tokens(document));
  let hit = 0;
  for (const t of q) if (d.has(t)) hit++;
  return hit / q.size;
}

export function normalize(scores: number[]): number[] {
  if (!scores.length) return [];
  const high = Math.max(...scores),
    low = Math.min(...scores);
  if (high <= low) return scores.map(() => (high > 0 ? 1 : 0));
  return scores.map((s) => (s - low) / (high - low));
}

export type Scored = {
  /** Combined score, 0 to 1. */
  score: number;
  bm25: number;
  vector: number;
  coverage: number;
};

/**
 * Scores documents for a query. `rank` is each document's provider rank-fusion score (higher is
 * better, any scale) and `citations` its citation count; both are optional.
 */
export function fuse(
  query: string,
  docs: { text: string; rank?: number; citations?: number | null; hasAbstract?: boolean }[],
): Scored[] {
  const texts = docs.map((d) => d.text);
  const bm25 = normalize(bm25Scores(query, texts));
  const q = hashedVector(query);
  const vector = texts.map((t) => cosine(q, hashedVector(t)));
  const coverage = texts.map((t) => termCoverage(query, t));
  // Rank-fusion scores are ratios (1/rank summed), so they are scaled by the best score: min-max
  // would give the top result the full weight however close the next one is.
  const ranks = docs.map((d) => Math.max(0, d.rank ?? 0));
  const best = Math.max(0, ...ranks);
  const rank = ranks.map((r) => (best > 0 ? r / best : 0));
  const impact = normalize(docs.map((d) => Math.log10((d.citations ?? 0) + 1)));
  return docs.map((d, i) => ({
    score:
      WEIGHTS.rank * rank[i] +
      WEIGHTS.bm25 * bm25[i] +
      WEIGHTS.vector * vector[i] +
      WEIGHTS.coverage * coverage[i] +
      WEIGHTS.impact * impact[i] +
      WEIGHTS.abstract * (d.hasAbstract ? 1 : 0),
    bm25: bm25[i],
    vector: vector[i],
    coverage: coverage[i],
  }));
}
