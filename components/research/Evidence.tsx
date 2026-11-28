'use client';

import { ExternalLink, Quote } from 'lucide-react';
import { RELATION_LABELS, type EvidenceRelation } from '@/lib/research/taxonomy';
import { Badge } from '../ui';

export type EvidenceItem = {
  id: string; relation: EvidenceRelation; quote: string | null; section: string | null; basis: string; origin: string; note: string | null;
  paper: { id: string; ref: string; title: string; year: number | null; venue: string | null; url: string | null; doi: string | null; is_retracted: boolean; authors: { name: string }[] } | null;
};

const BASIS: Record<string, string> = { full_text: 'Full text', abstract: 'Abstract', title: 'Title only', metadata: 'Not quoted' };
const ORIGIN: Record<string, string> = { author_stated: 'Author-stated', ai: 'AI-selected, quote verified', rule: 'Rule-based', user: 'Added by you' };
const RELATION_TONE: Record<EvidenceRelation, 'blue' | 'neutral' | 'danger' | 'closed'> = { supporting: 'blue', related: 'neutral', opposing: 'danger', addressing: 'closed' };

export const authorsShort = (authors: { name: string }[]) => (authors.length ? `${authors[0].name.split(/\s+/).at(-1)}${authors.length > 1 ? ' et al.' : ''}` : 'Unknown author');

/** One evidence item: the source paper and the exact passage, with basis and origin labelled. */
export function EvidenceRow({ item, onOpen }: { item: EvidenceItem; onOpen?: (paperId: string) => void }) {
  const p = item.paper;
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={RELATION_TONE[item.relation]}>{RELATION_LABELS[item.relation]}</Badge>
        <Badge>{BASIS[item.basis] ?? item.basis}{item.section ? ` · ${item.section}` : ''}</Badge>
        <span className="text-[12px] text-muted">{ORIGIN[item.origin] ?? item.origin}</span>
        {p?.is_retracted && <Badge tone="danger">Retracted</Badge>}
      </div>
      {item.quote && (
        <blockquote className="mt-2 flex gap-2 border-l-2 border-brand/40 pl-3 text-[14px] leading-relaxed">
          <Quote className="mt-1 size-3.5 shrink-0 text-brand" aria-hidden /><span>“{item.quote}”</span>
        </blockquote>
      )}
      {item.note && <p className="mt-1 text-[12px] text-muted">{item.note}</p>}
      {p && (
        <p className="mt-2 text-[13px]">
          <span className="font-mono text-[12px] text-muted">{p.ref}</span>{' '}
          {onOpen ? <button onClick={() => onOpen(p.id)} className="text-left font-medium text-brand hover:underline">{p.title}</button> : <span className="font-medium">{p.title}</span>}
          <span className="text-muted"> · {authorsShort(p.authors)} ({p.year ?? 'n.d.'}){p.venue ? ` · ${p.venue}` : ''}</span>
          {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex items-center text-muted hover:text-foreground" aria-label={`Open ${p.title} at the publisher or index`}><ExternalLink className="size-3.5" /></a>}
        </p>
      )}
    </li>
  );
}
