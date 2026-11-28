/**
 * One HTTP helper for the outside scholarly services: a timeout, one retry on 429/5xx, a small
 * in-memory cache (searches repeat while people refine filters) and a clear error.
 */
import { USER_AGENT } from '../config';

export class SourceError extends Error {
  constructor(readonly source: string, message: string, readonly status = 503, readonly upstreamStatus?: number) {
    super(message);
    this.name = 'SourceError';
  }
}

class TtlCache {
  private items = new Map<string, { value: unknown; expires: number }>();
  constructor(private max: number, private ttlMs: number) {}
  get(key: string): unknown {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    this.items.delete(key);
    if (hit.expires < Date.now()) return undefined;
    this.items.set(key, hit);
    return hit.value;
  }
  set(key: string, value: unknown) {
    this.items.delete(key);
    this.items.set(key, { value, expires: Date.now() + this.ttlMs });
    while (this.items.size > this.max) this.items.delete(this.items.keys().next().value as string);
  }
}

const cache = new TtlCache(600, 10 * 60_000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tests swap this for a fake. */
export const net = { fetch: (input: string | URL, init?: RequestInit) => fetch(input, init) };

export type FetchOptions = {
  source: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  /** Pre-encoded bodies, e.g. OAuth form data. */
  rawBody?: string;
  /** Runs before each network attempt, after the cache lookup (including retries). */
  beforeFetch?: () => void;
  /** 'json' (default) or 'text' (XML feeds). */
  as?: 'json' | 'text';
  timeoutMs?: number;
  /** Cache key override (POST bodies); false to skip the cache. */
  cacheKey?: string | false;
  /** Spaces this service's requests at least `ms` apart in this process (keyed rate limits). */
  pace?: { key: string; ms: number; maxWaitMs?: number };
};

/** Services that told us to stop for a long time (circuit breaker), with how to fix it. */
const blockedUntil = new Map<string, number>();
const HINTS: Record<string, string> = {
  OpenAlex: 'Set OPENALEX_API_KEY (free from OpenAlex) for a dedicated daily budget',
  'Semantic Scholar': 'Set SEMANTIC_SCHOLAR_API_KEY for a higher limit',
};
export const resetCircuitBreakers = () => blockedUntil.clear();

/** The next free start time per paced service. */
const paceNext = new Map<string, number>();

/** Waits for this service's next free slot; throws when the queue is longer than maxWaitMs. */
async function waitTurn(pace: NonNullable<FetchOptions['pace']>, source: string) {
  const now = Date.now();
  const start = Math.max(now, paceNext.get(pace.key) ?? 0);
  if (start - now > (pace.maxWaitMs ?? 15_000)) throw new SourceError(source, `${source} is busy (rate limit).`, 429);
  paceNext.set(pace.key, start + pace.ms);
  if (start > now) await sleep(start - now);
}

/** GET or POST, parsed; null on 404. Throws SourceError when the service fails twice. */
export async function fetchSource<T = any>(url: string | URL, options: FetchOptions): Promise<T | null> {
  const key = options.cacheKey === false ? null : options.cacheKey ?? `${options.method ?? 'GET'} ${url} ${options.rawBody ?? (options.body ? JSON.stringify(options.body) : '')}`;
  if (key) {
    const hit = cache.get(key);
    if (hit !== undefined) return hit as T | null;
  }
  const blocked = blockedUntil.get(options.source);
  if (blocked && blocked > Date.now()) {
    throw new SourceError(options.source, `${options.source} is rate limited until ${new Date(blocked).toISOString().slice(11, 16)} UTC${HINTS[options.source] ? `. ${HINTS[options.source]}` : ''}.`, 429);
  }
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: options.as === 'text' ? 'application/xml, text/xml, */*' : 'application/json', ...options.headers };
  if (options.body !== undefined && options.rawBody === undefined) headers['Content-Type'] = 'application/json';
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    if (options.pace) await waitTurn(options.pace, options.source);
    options.beforeFetch?.();
    try {
      response = await net.fetch(url, {
        method: options.method ?? 'GET', headers,
        body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
        signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
      });
    } catch (error) {
      if (attempt === 0) { await sleep(500); continue; }
      throw new SourceError(options.source, `${options.source} did not answer (${(error as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}).`);
    }
    if (response.status === 404) {
      if (key) cache.set(key, null);
      return null;
    }
    if (response.ok) {
      try {
        const value = (options.as === 'text' ? await response.text() : await response.json()) as T;
        if (key) cache.set(key, value);
        return value;
      } catch {
        if (attempt === 0) { await sleep(500); continue; }
        throw new SourceError(options.source, `${options.source} returned an unreadable response.`);
      }
    }
    if (response.status === 429) {
      const after = Number(response.headers.get('retry-after'));
      // A long rate limit (an exhausted daily budget) is not worth retrying: fail fast until it resets.
      if (Number.isFinite(after) && after > 60) {
        blockedUntil.set(options.source, Date.now() + after * 1000);
        throw new SourceError(options.source, `${options.source} is rate limited for ${Math.round(after / 60)} minutes${HINTS[options.source] ? `. ${HINTS[options.source]}` : ''}.`, 429, 429);
      }
    }
    if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
      const after = Number(response.headers.get('retry-after'));
      // Paced services wait for their next slot instead (waitTurn at the top of the loop).
      if (!options.pace) await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 2500) : 800);
      continue;
    }
    throw new SourceError(options.source, `${options.source} answered ${response.status}.`, response.status === 429 ? 429 : 503, response.status);
  }
}

/** Decodes the XML entities feeds use (&amp; &lt; &#233; …). */
export function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Text of an XML fragment without its tags. */
export const stripTags = (text: string) => decodeXml(text.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/**
 * An abstract as plain text. Crossref-derived abstracts arrive as JATS (<jats:p>, <jats:title>Abstract</jats:title>),
 * sometimes entity-escaped, so tags are stripped again after decoding and a leading "Abstract" heading is dropped.
 */
export function cleanAbstract(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  // The heading goes before the tags: "Abstract concepts…" is a sentence, a <jats:title>Abstract</jats:title> is not.
  const heading = /^\s*<(?:jats:)?title[^>]*>\s*abstract\s*<\/(?:jats:)?title>/i;
  const once = stripTags(String(value).replace(heading, ''));
  const text = stripTags(once.replace(heading, '')).replace(/^abstract\s*[:.]\s*/i, '').replace(/^ABSTRACT\s+/, '').trim();
  return text || null;
}

/** Every match of <tag ...>…</tag> in `xml` (non-nested tags only). */
export function xmlAll(xml: string, tag: string): string[] {
  const out: string[] = [];
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  for (let match = pattern.exec(xml); match; match = pattern.exec(xml)) out.push(match[1]);
  return out;
}
export const xmlFirst = (xml: string, tag: string) => xmlAll(xml, tag)[0] ?? null;
