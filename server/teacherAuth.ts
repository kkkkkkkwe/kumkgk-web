import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { TEACHER_ACCOUNTS } from '../src/teacherAccounts.js';

export const TEACHER_SESSION_COOKIE = 'kgk_teacher_session';
export const TEACHER_SESSION_SECONDS = 12 * 60 * 60;

type HeaderValue = string | string[] | undefined;
export interface RequestLike {
  method?: string;
  headers?: Record<string, HeaderValue>;
  body?: unknown;
}

export interface TeacherSession {
  teacher: string;
  expiresAt: number;
}

export function getHeader(headers: RequestLike['headers'], key: string): string {
  const target = key.toLowerCase();
  const entry = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === target)?.[1];
  if (Array.isArray(entry)) return entry[0] ?? '';
  return entry ?? '';
}

export function isSameOrigin(req: RequestLike): boolean {
  const origin = getHeader(req.headers, 'origin');
  if (!origin) return true;
  const host = getHeader(req.headers, 'x-forwarded-host') || getHeader(req.headers, 'host');
  try {
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}

function getSecret(): string {
  const secret = process.env.TEACHER_AUTH_SECRET || '';
  if (secret.length < 32) throw new Error('TEACHER_AUTH_SECRET не настроен (нужно не менее 32 символов)');
  return secret;
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCodeMap(): Record<string, string> {
  const raw = process.env.TEACHER_CODES_JSON;
  if (!raw) throw new Error('TEACHER_CODES_JSON не настроен');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('TEACHER_CODES_JSON содержит некорректный JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('TEACHER_CODES_JSON должен быть объектом «ФИО: код»');
  }
  const out: Record<string, string> = Object.create(null);
  for (const [name, code] of Object.entries(parsed)) {
    if (typeof code === 'string' && code.length >= 8 && TEACHER_ACCOUNTS.includes(name as (typeof TEACHER_ACCOUNTS)[number])) {
      out[name] = code;
    }
  }
  return out;
}

export function verifyTeacherCode(name: string, code: string): boolean {
  if (!TEACHER_ACCOUNTS.includes(name as (typeof TEACHER_ACCOUNTS)[number])) return false;
  if (typeof code !== 'string' || code.length < 8 || code.length > 64) return false;
  const saved = readCodeMap()[name];
  if (!saved) return false;
  const suppliedHash = createHash('sha256').update(code.trim()).digest();
  const expectedHash = createHash('sha256').update(saved.trim()).digest();
  return safeEqual(suppliedHash, expectedHash);
}

function sign(payload: string): string {
  return createHmac('sha256', getSecret()).update(payload).digest('base64url');
}

export function createTeacherSessionToken(teacher: string): string {
  const payload = Buffer.from(
    JSON.stringify({ teacher, exp: Math.floor(Date.now() / 1000) + TEACHER_SESSION_SECONDS }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function getCookie(headers: RequestLike['headers'], name: string): string {
  const cookie = getHeader(headers, 'cookie');
  for (const part of cookie.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}

export function getTeacherSession(req: RequestLike): TeacherSession | null {
  const token = getCookie(req.headers, TEACHER_SESSION_COOKIE);
  if (!token) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  try {
    const expected = Buffer.from(sign(payload));
    const supplied = Buffer.from(signature);
    if (!safeEqual(expected, supplied)) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    if (!decoded || typeof decoded !== 'object') return null;
    const data = decoded as { teacher?: unknown; exp?: unknown };
    if (
      typeof data.teacher !== 'string' ||
      !TEACHER_ACCOUNTS.includes(data.teacher as (typeof TEACHER_ACCOUNTS)[number]) ||
      typeof data.exp !== 'number' ||
      !Number.isInteger(data.exp) ||
      data.exp <= Math.floor(Date.now() / 1000)
    ) return null;
    return { teacher: data.teacher, expiresAt: data.exp };
  } catch {
    return null;
  }
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${TEACHER_SESSION_COOKIE}=${token}; Path=/; Max-Age=${TEACHER_SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function expiredSessionCookie(secure: boolean): string {
  return `${TEACHER_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function isSecureRequest(req: RequestLike): boolean {
  return getHeader(req.headers, 'x-forwarded-proto') === 'https' || process.env.VERCEL === '1';
}

/**
 * Build the base URL from the public host that received this request.
 * On Vercel, VERCEL_URL may point at a deployment-specific hostname;
 * using it for an internal fetch can bypass the public project domain.
 */
export function getPublicBaseUrl(req: RequestLike): string {
  const host = getHeader(req.headers, 'x-forwarded-host') || getHeader(req.headers, 'host');
  if (host) {
    const proto = getHeader(req.headers, 'x-forwarded-proto') || (host.includes('localhost') ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  const vercelUrl = process.env.VERCEL_URL;
  if (vercelUrl) return `https://${vercelUrl}`;
  throw new Error('Не удалось определить адрес приложения');
}

export function normalizeTeacherName(value: string): string {
  return value.toLocaleUpperCase('ru').replace(/[\s.]+/g, '');
}

export function normalizeGroupName(value: string): string {
  return value.toLocaleUpperCase('ru').replace(/\s+/g, '');
}
