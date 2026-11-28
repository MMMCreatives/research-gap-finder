import type { Metadata } from 'next';
import { WorkspaceMount } from '@/components/WorkspaceMount';

export const metadata: Metadata = { title: 'Workspace' };

/** Every /app/* URL serves the workspace SPA; its router picks the page (workspace/routes.ts). */
export default function Workspace() {
  return <WorkspaceMount />;
}
