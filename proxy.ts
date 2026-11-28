import { NextResponse, type NextRequest } from 'next/server';

/**
 * With APP_PASSWORD set, workspace pages need the session cookie; the API checks it itself
 * (lib/server/auth.ts). The cookie's value is verified server-side, so this is only a redirect.
 */
export function proxy(request: NextRequest) {
  if (!process.env.APP_PASSWORD?.trim()) return NextResponse.next();
  if (request.cookies.get('rg_session')?.value) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.search = `?next=${encodeURIComponent(request.nextUrl.pathname)}`;
  url.pathname = '/login';
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/app/:path*'] };
