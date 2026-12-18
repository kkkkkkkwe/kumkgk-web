import { isIP } from 'node:net';

type HeaderValue = string | string[] | undefined;
export interface RequestLike {
  method?: string;
  headers?: Record<string, HeaderValue>;
  body?: unknown;
  socket?: { remoteAddress?: string; encrypted?: boolean };
}

export function getHeader(headers: RequestLike['headers'], key: string): string {
  const entry = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
  return typeof entry === 'string' ? entry : '';
}

export function isSecureRequest(req: RequestLike): boolean {
  return process.env.VERCEL === '1' || process.env.NODE_ENV === 'production' || req.socket?.encrypted === true;
}

export function isSameOrigin(req: RequestLike): boolean {
  const method = (req.method ?? 'GET').toUpperCase();
  const write = method !== 'GET' && method !== 'HEAD';
  if (getHeader(req.headers, 'sec-fetch-site') === 'cross-site') return false;
  const origin = getHeader(req.headers, 'origin');
  if (write && !/^application\/json(?:\s*;|$)/i.test(getHeader(req.headers, 'content-type'))) return false;
  if (!origin) return !write;
  const host = getHeader(req.headers, 'host');
  if (!host) return false;
  try {
    const expected = new URL(`${isSecureRequest(req) ? 'https' : 'http'}://${host}`);
    return origin === expected.origin;
  } catch {
    return false;
  }
}

// Trust forwarding headers only when Vercel itself controls them.
export function clientIp(req: RequestLike): string {
  const value = (process.env.VERCEL === '1'
    ? getHeader(req.headers, 'x-vercel-forwarded-for') || getHeader(req.headers, 'x-forwarded-for')
    : req.socket?.remoteAddress ?? '').trim();
  return isIP(value) ? value : 'unknown';
}

export function readBody(body: unknown): Record<string, unknown> | null {
  try {
    if (typeof body === 'string') {
      if (Buffer.byteLength(body) > 16_384) return null;
      body = JSON.parse(body);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > 16_384) return null;
    return body as Record<string, unknown>;
  } catch { return null; }
}

const localLimits = new Map<string, { count: number; expires: number }>();
export function consumeLocalLimit(key: string, limit: number, seconds: number): boolean {
  const now = Date.now();
  let current = localLimits.get(key);
  if (!current || current.expires <= now) {
    if (localLimits.size >= 4096) {
      for (const [k,v] of localLimits) if (v.expires <= now) localLimits.delete(k);
      if (localLimits.size >= 4096 && !localLimits.has(key)) return false;
    }
    current = { count: 0, expires: now + seconds * 1000 };
    localLimits.set(key, current);
  }
  if (current.count >= limit) return false;
  current.count++;
  return true;
}
