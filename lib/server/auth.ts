/**
 * Accounts in the Open Source Edition: one local researcher owns every project. With APP_PASSWORD
 * set, a signed session cookie (an HMAC of the password) is required; without it the instance is
 * open, which suits a laptop or a private network.
 */
import 'server-only';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getCookie, setCookie, deleteCookie } from './cookies';
import { db, now } from './db';
import { HttpError } from './http';

export const SESSION_COOKIE = 'rg_session';
export const ANON_COOKIE = 'rg_anon';
const SESSION_DAYS = 30;

export type User = {
  id: string;
  email: string;
  name: string;
  plan: string;
  level: string | null;
  discipline: string | null;
  created_at: string;
};

export const LOCAL_USER_ID = 'local';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');

const password = () => process.env.APP_PASSWORD?.trim() ?? '';
export const authEnabled = () => Boolean(password());
const secureCookies = () => process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1';

/** The session cookie value: changes whenever APP_PASSWORD or SESSION_SECRET changes. */
function sessionValue(candidate = password()) {
  return createHmac('sha256', process.env.SESSION_SECRET?.trim() || 'research-gap-finder-oss')
    .update(`session:${candidate}`)
    .digest('hex');
}
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

let ensured: Promise<User> | null = null;
/** The local researcher, created on first use. */
export function localUser(): Promise<User> {
  ensured ??= (async () => {
    const existing = await db.get<User>('users', LOCAL_USER_ID);
    if (existing) return { ...existing, plan: 'free' };
    const user: User = {
      id: LOCAL_USER_ID,
      email: process.env.APP_USER_EMAIL?.trim() || '',
      name: process.env.APP_USER_NAME?.trim() || 'Researcher',
      plan: 'free',
      level: null,
      discipline: null,
      created_at: now(),
    };
    await db.create('users', LOCAL_USER_ID, user);
    return user;
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

export async function userFromRequest(request: Request): Promise<User | null> {
  if (authEnabled()) {
    const cookie = getCookie(request, SESSION_COOKIE) ?? '';
    if (!cookie || !same(cookie, sessionValue())) return null;
  }
  return localUser();
}

export async function requireUser(request: Request): Promise<User> {
  const user = await userFromRequest(request);
  if (!user) throw new HttpError(401, 'Sign in to continue.', 'auth');
  return user;
}

export function checkPassword(candidate: string) {
  return authEnabled() && same(sessionValue(candidate), sessionValue());
}

export function startSession(response: Response) {
  setCookie(response, SESSION_COOKIE, sessionValue(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(),
    path: '/',
    expires: new Date(Date.now() + SESSION_DAYS * 86400_000),
  });
}

export function endSession(response: Response) {
  deleteCookie(response, SESSION_COOKIE);
}

/** Kept for API parity with the hosted edition (anonymous runs are claimed there after sign-up). */
export function anonToken(request: Request): string | null {
  return getCookie(request, ANON_COOKIE) ?? null;
}

export function setAnonToken(response: Response, value: string) {
  setCookie(response, ANON_COOKIE, value, { httpOnly: true, sameSite: 'lax', secure: secureCookies(), path: '/', maxAge: 7 * 86400 });
}

/** A one-way hash of the client address (the address itself is never stored). */
export function ipHash(request: Request): string {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'local';
  return sha256(`${process.env.IP_HASH_SALT || 'rg'}:${ip}`).slice(0, 32);
}

/** Creates a user document directly (tests and seeding; this edition has one local user). */
export async function createUser(input: { email: string; name: string; plan?: string }): Promise<User> {
  const user: User = {
    id: crypto.randomUUID(),
    email: input.email.toLowerCase(),
    name: input.name,
    plan: input.plan ?? 'free',
    level: null,
    discipline: null,
    created_at: now(),
  };
  await db.create('users', user.id, user);
  return user;
}
