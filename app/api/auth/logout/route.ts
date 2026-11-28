import { route } from '@/lib/server/api';
import { endSession } from '@/lib/server/auth';

export const POST = route(async () => {
  const response = Response.json({ ok: true });
  endSession(response);
  return response;
});
