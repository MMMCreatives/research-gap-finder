import { Suspense } from 'react';
import { PageLoader } from '@/components/ui';
import { AppShell } from '@/components/app/AppShell';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<PageLoader fullscreen label="Loading workspace…" />}><AppShell>{children}</AppShell></Suspense>;
}
