'use client';

import { ArrowUpRight } from 'lucide-react';
import { HOSTED_URL } from '@/lib/edition';
import { cx } from './ui';

/** Marks a hosted-edition feature and links to it. */
export function HostedBadge({ className }: { className?: string }) {
  return (
    <a
      href={HOSTED_URL}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={cx(
        'inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted hover:border-brand hover:text-brand',
        className,
      )}
    >
      Hosted edition
      <ArrowUpRight className="size-3" aria-hidden />
    </a>
  );
}
