import { z } from 'zod';
import { body, HttpError, route } from '@/lib/server/api';
import { authEnabled, checkPassword, startSession } from '@/lib/server/auth';

/** Signs in to a password-protected instance (APP_PASSWORD). */
export const POST = route(async (request: Request) => {
  if (!authEnabled()) return Response.json({ ok: true });
  const { password } = await body(request, z.object({ password: z.string().min(1).max(500) }));
  if (!checkPassword(password)) throw new HttpError(401, 'That password is not right.');
  const response = Response.json({ ok: true });
  startSession(response);
  return response;
});
