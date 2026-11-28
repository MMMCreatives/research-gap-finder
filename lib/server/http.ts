/** Route-handler helpers: typed errors, JSON bodies validated with zod, one error shape. */
import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import type { z } from 'zod';
import { reportError } from '@/lib/errorReporter';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const ok = (data: unknown, init?: ResponseInit) => Response.json(data, init);

export async function body<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new HttpError(400, 'Request body must be JSON.');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}`);
  }
  return parsed.data;
}

/** Route params as a promise, as Next.js passes them. */
export type RouteContext<P extends Record<string, string | undefined> = Record<string, string | undefined>> = { params: Promise<P> };

type Handler<C> = (request: Request, context: C) => Promise<Response> | Response;

let onRequest: (() => void) | undefined;
/** Hook run after each successful API request (jobs.ts uses it to keep unattended jobs moving). */
export const setRequestHook = (hook: () => void) => {
  onRequest = hook;
};

/**
 * Wraps a Next.js route handler so thrown HttpErrors become JSON errors and other errors are
 * logged without request text. Next.js control flow (prerender aborts, redirects) passes through.
 */
export function route<C extends RouteContext<any> = RouteContext>(handler: Handler<C>) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      const response = await handler(request, context);
      onRequest?.();
      return response;
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof HttpError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
      console.error(
        JSON.stringify({
          level: 'error',
          at: new URL(request.url).pathname,
          error: (error as Error)?.name,
          message: (error as Error)?.message?.slice(0, 300),
        }),
      );
      reportError(error, { path: new URL(request.url).pathname, method: request.method });
      return Response.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
    }
  };
}
