'use client';

import dynamic from 'next/dynamic';
import { PageLoader } from './ui';

/** The workspace SPA renders in the browser only (its router reads the URL directly). */
const WorkspaceApp = dynamic(() => import('@/workspace/router'), {
  ssr: false,
  loading: () => <PageLoader fullscreen label="Loading workspace…" />,
});

export function WorkspaceMount() {
  return <WorkspaceApp />;
}
