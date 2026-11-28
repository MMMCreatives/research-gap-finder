/** Calls a Next.js route handler with a request and route params. */
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

export const endpoint =
  (handler: unknown) =>
  async (request: Request, _ctx?: unknown, params: Record<string, string> = {}) =>
    await (handler as Handler)(request, { params: Promise.resolve(params) });
