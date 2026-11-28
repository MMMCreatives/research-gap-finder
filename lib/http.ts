import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * Wraps a Route Handler: known errors become `{ error }` JSON with their status, invalid ids 404, and
 * anything else a logged 500 that does not leak internals.
 */
export function route<C>(handler: (request: Request, context: C) => Promise<Response>) {
  return async (request: Request, context: C) => {
    try {
      return await handler(request, context);
    } catch (error) {
      // Next.js control flow (prerender aborts from connection(), redirects) must pass through.
      unstable_rethrow(error);
      if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
      if (error instanceof z.ZodError)
        return Response.json({ error: error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') }, { status: 400 });
      // Postgres: malformed uuid in a path segment.
      if ((error as { code?: string })?.code === '22P02') return Response.json({ error: 'Not found.' }, { status: 404 });
      console.error('[api]', error);
      return Response.json({ error: 'Something went wrong. Check the server log.' }, { status: 500 });
    }
  };
}

export async function body<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  let data: unknown;
  try {
    data = await request.json();
  } catch {
    throw new HttpError(400, 'Send a JSON body.');
  }
  return schema.parse(data);
}

export function found<T>(value: T | null | undefined, what = 'Not found.'): T {
  if (value === null || value === undefined) throw new HttpError(404, what);
  return value;
}
