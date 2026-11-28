import { Suspense } from 'react';
import { PageLoader } from '@/components/ui';
import { ProjectShell } from '@/components/app/ProjectShell';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<PageLoader label="Loading project…" />}><ProjectShell>{children}</ProjectShell></Suspense>;
}
