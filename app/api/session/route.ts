import { cookies } from 'next/headers';
import { z } from 'zod';
import { authEnabled, SESSION_COOKIE, sameToken, sessionToken } from '@/lib/auth';
import { body, HttpError, route } from '@/lib/http';

export const POST = route(async (request) => {
  if (!authEnabled()) return Response.json({ ok: true });
  const { password } = await body(request, z.object({ password: z.string().max(500) }));
  if (!sameToken(await sessionToken(password), await sessionToken())) throw new HttpError(401, 'That password is not right.');
  (await cookies()).set(SESSION_COOKIE, await sessionToken(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return Response.json({ ok: true });
});

export const DELETE = route(async () => {
  (await cookies()).delete(SESSION_COOKIE);
  return Response.json({ ok: true });
});
