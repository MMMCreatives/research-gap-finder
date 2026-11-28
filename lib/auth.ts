/**
 * Optional single-password gate for self-hosted instances. With APP_PASSWORD unset the app is open,
 * which suits a laptop or a private network. The session cookie holds an HMAC of the password, so
 * changing APP_PASSWORD signs everyone out.
 */
export const SESSION_COOKIE = 'rgf_session';

export const authEnabled = () => Boolean(process.env.APP_PASSWORD?.trim());

export async function sessionToken(password = process.env.APP_PASSWORD?.trim() ?? ''): Promise<string> {
  const secret = process.env.SESSION_SECRET?.trim() || 'research-gap-finder-oss';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`session:${password}`));
  return Buffer.from(signature).toString('hex');
}

/** Constant-time comparison of two hex strings. */
export function sameToken(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
