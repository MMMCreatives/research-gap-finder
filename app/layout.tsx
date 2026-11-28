import type { Metadata } from 'next';
import Link from 'next/link';
import { HOSTED_URL, SITE } from '@/lib/site';
import './globals.css';

export const metadata: Metadata = {
  title: { default: `${SITE.name} (Open Source)`, template: `%s · ${SITE.name} OSS` },
  description:
    'Self-hosted research gap finder: search scholarly sources, screen abstracts, build an evidence matrix and find source-linked research gaps.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
            <Link href="/" className="flex items-center gap-2 font-semibold text-ink">
              <span aria-hidden className="grid size-7 place-items-center rounded-md bg-brand text-sm text-white">
                RG
              </span>
              <span>
                {SITE.name} <span className="font-normal text-muted">· Open Source</span>
              </span>
            </Link>
            <nav className="flex items-center gap-4 text-sm">
              <Link href="/" className="text-muted hover:text-ink">
                Projects
              </Link>
              <a href={SITE.repo} className="hidden text-muted hover:text-ink sm:inline" target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a href={HOSTED_URL} className="text-brand hover:text-brand-strong" target="_blank" rel="noreferrer">
                Hosted edition
              </a>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
        <footer className="border-t border-line bg-surface">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
            <p>
              {SITE.name} {SITE.edition}. MIT licence. Results describe the papers retrieved, not the whole field.
            </p>
            <p>
              Need full-text runs, monitoring and reports?{' '}
              <a href={HOSTED_URL} className="text-brand hover:underline" target="_blank" rel="noreferrer">
                researchgapfinder.com
              </a>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
