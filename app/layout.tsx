import type { Metadata } from 'next';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: { default: 'Research Gap Finder (Open Source)', template: '%s · Research Gap Finder' },
  description:
    'Self-hosted research gap finder: search scholarly sources, screen abstracts, build an evidence matrix and find source-linked research gaps.',
  applicationName: 'Research Gap Finder',
  robots: { index: false, follow: false },
  icons: { icon: [{ url: '/favicon.ico', sizes: '32x32' }, { url: '/favicon.svg', type: 'image/svg+xml' }] },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
