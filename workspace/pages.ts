/**
 * The workspace pages and layouts, listed explicitly (the hosted edition builds this list with
 * Vite's import.meta.glob). Keys are the file paths the route table is derived from.
 */
import type { ComponentType, ReactNode } from 'react';
import RootLayout from './layout';
import ProjectLayout from './project/[id]/layout';

type Module = { default: ComponentType };

export const PAGES: Record<string, () => Promise<Module>> = {
  '/workspace/home/page.tsx': () => import('./home/page'),
  '/workspace/projects/page.tsx': () => import('./projects/page'),
  '/workspace/saved-gaps/page.tsx': () => import('./saved-gaps/page'),
  '/workspace/new/page.tsx': () => import('./new/page'),
  '/workspace/project/[id]/overview/page.tsx': () => import('./project/[id]/overview/page'),
  '/workspace/project/[id]/scope/page.tsx': () => import('./project/[id]/scope/page'),
  '/workspace/project/[id]/discovery/page.tsx': () => import('./project/[id]/discovery/page'),
  '/workspace/project/[id]/literature/page.tsx': () => import('./project/[id]/literature/page'),
  '/workspace/project/[id]/literature/[paperId]/page.tsx': () => import('./project/[id]/literature/[paperId]/page'),
  '/workspace/project/[id]/matrix/page.tsx': () => import('./project/[id]/matrix/page'),
  '/workspace/project/[id]/gaps/page.tsx': () => import('./project/[id]/gaps/page'),
  '/workspace/project/[id]/gaps/[gapId]/page.tsx': () => import('./project/[id]/gaps/[gapId]/page'),
};

export const LAYOUTS: Record<string, { default: ComponentType<{ children: ReactNode }> }> = {
  '/workspace/layout.tsx': { default: RootLayout },
  '/workspace/project/[id]/layout.tsx': { default: ProjectLayout },
};
