import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TEACHER_ACCOUNTS } from '../src/teacherAccounts.js';
import { getHeader, type RequestLike } from './requestSecurity.js';
import { equalFilter, filteredPath, supabaseFetch } from './supabase.js';
export { isSameOrigin, isSecureRequest, type RequestLike } from './requestSecurity.js';

export const TEACHER_SESSION_COOKIE = 'kgk_teacher_session';
export const TEACHER_SESSION_SECONDS = 12 * 60 * 60;
export interface TeacherSession { teacher: string; expiresAt: number; }

export function knownTeacher(name: string): boolean {
  return TEACHER_ACCOUNTS.includes(name as (typeof TEACHER_ACCOUNTS)[number]);
}

function getSecret(): string {
  const secret = process.env.TEACHER_AUTH_SECRET || '';
  if (secret.length < 32) throw new Error('Invalid authentication configuration');
  return secret;
}
function readCodeMap(): Record<string, string> {
  const parsed = JSON.parse(process.env.TEACHER_CODES_JSON || 'null');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid authentication configuration');
  const out: Record<string, string> = Object.create(null);
  for (const [name, code] of Object.entries(parsed)) {
    if (knownTeacher(name) && typeof code === 'string') {
      const value = code.trim();
      if (value.length >= 12 && value.length <= 64) out[name] = value;
    }
  }
  const counts = new Map<string, number>();
  for (const value of Object.values(out)) counts.set(value, (counts.get(value) ?? 0) + 1);
  for (const name of Object.keys(out)) if (counts.get(out[name]) !== 1) delete out[name];
  return out;
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyTeacherCode(name: string, code: string): boolean {
  if (!knownTeacher(name) || code.length > 64 || code.trim().length < 12) return false;
  const saved = readCodeMap()[name];
  if (!saved) return false;
  return safeEqual(createHash('sha256').update(code.trim()).digest(), createHash('sha256').update(saved).digest());
}

function sessionDigest(token: string): string {
  return createHmac('sha256', getSecret()).update('session:' + token).digest('hex');
}
function codeVersion(teacher: string): string {
  const code = readCodeMap()[teacher];
  return code ? createHmac('sha256', getSecret()).update(JSON.stringify(['code', teacher, code])).digest('hex') : '';
}
function tokenFrom(req: RequestLike): string {
  const matches = getHeader(req.headers, 'cookie').split(';').map(part => part.trim()).filter(part => part.startsWith(TEACHER_SESSION_COOKIE + '='));
  if (matches.length !== 1) return '';
  const token = matches[0].slice(TEACHER_SESSION_COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '';
}

export async function createTeacherSessionToken(teacher: string): Promise<string> {
  const version = codeVersion(teacher);
  if (!version) throw new Error('Unknown teacher');
  const token = randomBytes(32).toString('base64url');
  const response = await supabaseFetch('kgk_teacher_sessions', {
    method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ token_hash: sessionDigest(token), teacher, code_version: version, expires_at: new Date(Date.now() + TEACHER_SESSION_SECONDS * 1000).toISOString() }),
  });
  if (!response.ok) throw new Error('Session storage unavailable');
  return token;
}

export async function getTeacherSession(req: RequestLike): Promise<TeacherSession | null> {
  const token = tokenFrom(req);
  if (!token) return null;
  const response = await supabaseFetch(filteredPath('kgk_teacher_sessions', {
    select: 'teacher,code_version,expires_at', token_hash: equalFilter(sessionDigest(token)), limit: '1',
  }));
  if (!response.ok) throw new Error('Session storage unavailable');
  const [row] = await response.json() as { teacher: string; code_version: string; expires_at: string }[];
  if (!row || !knownTeacher(row.teacher) || !row.code_version || row.code_version !== codeVersion(row.teacher)) return null;
  const expiry = Date.parse(row.expires_at);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return null;
  return { teacher: row.teacher, expiresAt: Math.floor(expiry / 1000) };
}

export async function revokeTeacherSession(req: RequestLike): Promise<void> {
  const token = tokenFrom(req);
  if (!token) return;
  const response = await supabaseFetch(filteredPath('kgk_teacher_sessions', { token_hash: equalFilter(sessionDigest(token)) }), { method: 'DELETE' });
  if (!response.ok) throw new Error('Session revocation unavailable');
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${TEACHER_SESSION_COOKIE}=${token}; Path=/; Max-Age=${TEACHER_SESSION_SECONDS}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
export function expiredSessionCookie(secure: boolean): string {
  return `${TEACHER_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function normalizeTeacherName(value: string): string {
  return value.toLocaleUpperCase('ru').replace(/[\s.]+/g, '');
}
export function normalizeGroupName(value: string): string {
  return value.toLocaleUpperCase('ru').replace(/\s+/g, '');
}
