/** Shared pieces for API route handlers. Importing this also boots the job worker. */
import 'server-only';
import './boot';
import { HttpError } from './http';
import { gapInProject } from './gaps';
import { paperInProject } from './papers';
import { ownedProject, projectFor } from './projects';

export { ok, body, route, HttpError } from './http';
export type Ctx<P extends Record<string, string>> = { params: Promise<P> };

/** Query parameters of a request URL. */
export const searchParams = (request: Request) => new URL(request.url).searchParams;

export async function readProject(request: Request, ctx: Ctx<{ id: string }>) {
  const { id } = await ctx.params;
  return await projectFor(request, id);
}

export async function writeProject(request: Request, ctx: Ctx<{ id: string }>) {
  const { id } = await ctx.params;
  return await ownedProject(request, id);
}

export async function gapOr404(projectId: string, gapId: string) {
  const gap = await gapInProject(projectId, gapId);
  if (!gap) throw new HttpError(404, 'Gap not found.');
  return gap;
}

export async function paperOr404(projectId: string, paperId: string) {
  const paper = await paperInProject(projectId, paperId);
  if (!paper) throw new HttpError(404, 'Paper not found.');
  return paper;
}

/** Idempotency key from the client header, scoped to the actor, or a fresh one. */
export function idempotency(request: Request, scope: string) {
  const key = request.headers.get('idempotency-key')?.slice(0, 100);
  return key ? `${scope}:${key}` : `${scope}:${crypto.randomUUID()}`;
}
