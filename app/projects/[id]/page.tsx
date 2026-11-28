import { Suspense } from 'react';
import { ProjectWorkspace } from '@/components/ProjectWorkspace';

export default function ProjectPage({ params }: PageProps<'/projects/[id]'>) {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading project…</p>}>
      <Workspace params={params} />
    </Suspense>
  );
}

async function Workspace({ params }: Pick<PageProps<'/projects/[id]'>, 'params'>) {
  const { id } = await params;
  return <ProjectWorkspace id={id} />;
}
