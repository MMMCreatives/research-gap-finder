import { Suspense } from 'react';
import { PageLoader } from '@/components/ui';
import { NewProject } from './NewProject';

export default function Page() {
  return <Suspense fallback={<PageLoader />}><NewProject /></Suspense>;
}
