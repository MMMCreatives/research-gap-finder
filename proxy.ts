import { NextResponse, type NextRequest } from 'next/server';
import { authEnabled, SESSION_COOKIE, sameToken, sessionToken } from '@/lib/auth';

/** When APP_PASSWORD is set, every page and API except the sign-in flow needs the session cookie. */
export async function proxy(request: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = request.nextUrl;
  if (pathname === '/login' || pathname === '/api/session' || pathname === '/api/status') return NextResponse.next();
  const cookie = request.cookies.get(SESSION_COOKIE)?.value ?? '';
  if (cookie && sameToken(cookie, await sessionToken())) return NextResponse.next();
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|ico|webp)$).*)'],
};
