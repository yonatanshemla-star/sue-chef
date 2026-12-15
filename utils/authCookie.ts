export type AuthRole = 'admin' | 'lawyer';

export const AUTH_COOKIE_NAME = 'sue_chef_auth';
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 180; // 180 days

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.ADMIN_PASSWORD;
  if (!secret) {
    throw new Error('Missing AUTH_SECRET or ADMIN_PASSWORD environment variable');
  }
  return secret;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computeHmac(payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(getAuthSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signAuthRole(role: AuthRole): Promise<string> {
  const sig = await computeHmac(role);
  return `${role}.${sig}`;
}

export async function verifyAuthCookie(rawValue: string | undefined): Promise<AuthRole | null> {
  if (!rawValue) return null;
  const dotIdx = rawValue.indexOf('.');
  if (dotIdx === -1) return null;

  const role = rawValue.slice(0, dotIdx);
  const sig = rawValue.slice(dotIdx + 1);

  if (role !== 'admin' && role !== 'lawyer') return null;
  if (!sig) return null;

  try {
    const expected = await computeHmac(role);
    return timingSafeEqual(sig, expected) ? role : null;
  } catch {
    return null;
  }
}
