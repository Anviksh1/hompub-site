// Sign-in primitives. No imports, so `node --test` can load this file directly.
//
// A 6-digit PIN can be guessed offline from any plain hash, so PINs are stored as
// HMACs keyed by SESSION_KEY, a secret that is not in the database. Changing
// SESSION_KEY therefore signs everyone out AND invalidates every PIN.

export const SESSION_COOKIE = '__Host-att_session';
const DAY = 86_400_000;
export const SESSION = { ttlMs: 30 * DAY, maxMs: 180 * DAY } as const;
export const SETUP_CODE_MIN = 12;

const enc = new TextEncoder();

export interface Session {
  t: string;    // teacher id
  pv: number;   // the teacher's pin_version when this was issued
  iat: number;
  exp: number;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** HMAC of the parts under SESSION_KEY. JSON keeps ['a|b'] and ['a','b'] apart. */
export async function keyed(secret: string, ...parts: string[]): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(JSON.stringify(parts)))));
}

async function keyedMatches(secret: string, expected: string, ...parts: string[]): Promise<boolean> {
  const mac = fromB64url(expected);
  return !!mac && crypto.subtle.verify('HMAC', await hmacKey(secret), mac, enc.encode(JSON.stringify(parts)));
}

export function randomId(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(12)));
}

// -------------------------------------------------------------------- PINs

export function pinProblem(pin: unknown): string | null {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return 'The PIN must be exactly 6 digits.';
  const step = (Number(pin[1]) - Number(pin[0]) + 10) % 10;
  const regular = [...pin].every((c, i) => i === 0 || (Number(c) - Number(pin[i - 1]) + 10) % 10 === step);
  return regular && (step <= 1 || step === 9) ? 'That PIN is too easy to guess. Avoid 111111, 123456 and similar.' : null;
}

export async function hashPin(secret: string, pin: string): Promise<{ salt: string; hash: string }> {
  const salt = randomId();
  return { salt, hash: await keyed(secret, 'pin', salt, pin) };
}

export function checkPin(secret: string, salt: string, hash: string, pin: string): Promise<boolean> {
  return keyedMatches(secret, hash, 'pin', salt, pin);
}

/** Compare the setup code without leaking how much of it matched. */
export async function checkSetupCode(secret: string, expected: string, given: string): Promise<boolean> {
  return keyedMatches(secret, await keyed(secret, 'setup', expected), 'setup', given);
}

/** How a typed name is matched: "Dr. Asha  Rao" and "asha rao" are the same teacher. */
export function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase().replace(/[.\s]+/g, ' ').trim().replace(/^dr /, '');
}

// ----------------------------------------------------------------- session

export async function signSession(secret: string, s: Session): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(s)));
  return `${body}.${await keyed(secret, 'session', body)}`;
}

export async function readSession(secret: string, value: string | null, now: number): Promise<Session | null> {
  const [body, mac, extra] = (value ?? '').split('.');
  if (!body || !mac || extra !== undefined || !(await keyedMatches(secret, mac, 'session', body))) return null;
  const s = JSON.parse(new TextDecoder().decode(fromB64url(body)!)) as Session;
  return s.exp > now && now - s.iat < SESSION.maxMs ? s : null;
}

export function sessionCookie(value: string, maxAgeMs: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`;
}

export function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Browsers send Origin on every write, so a write without our own Origin is refused. */
export function originOk(method: string, origin: string | null, secFetchSite: string | null, self: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return origin === self;
  return (origin === null || origin === self) && (secFetchSite === null || secFetchSite === 'same-origin');
}

/** One network: an IPv4 address, or the first four groups (/64) of an IPv6 one. */
export function ipGroup(ip: string | null): string {
  if (!ip || !ip.includes(':')) return ip || 'unknown';
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...new Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).join(':');
}
