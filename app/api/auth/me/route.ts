import { ok, route } from '@/lib/server/api';
import { authEnabled, userFromRequest } from '@/lib/server/auth';
import { llmAvailable } from '@/lib/server/llm';
import { usageSummary } from '@/lib/server/usage';

export const GET = route(async (request: Request) => {
  const user = await userFromRequest(request);
  return ok({ user, usage: user ? await usageSummary(user.id) : null, ai: llmAvailable(), auth: authEnabled() });
});
