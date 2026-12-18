import { ECDH } from 'node:crypto';

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export function validPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.href !== value || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/') return false;
    const host = url.hostname;
    return host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' ||
      host === 'web.push.apple.com' || host === 'notify.windows.com' || host.endsWith('.notify.windows.com');
  } catch { return false; }
}

function decodeKey(value: unknown, length: number): Buffer | null {
  if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== length || bytes.toString('base64url') !== value.replace(/=+$/, '')) return null;
  return bytes;
}

export function validateSubscription(value: unknown): StoredPushSubscription | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const sub = value as { endpoint?: unknown; keys?: { auth?: unknown; p256dh?: unknown }; expirationTime?: unknown };
  if (!validPushEndpoint(sub.endpoint)) return null;
  const auth = decodeKey(sub.keys?.auth, 16);
  const p256dh = decodeKey(sub.keys?.p256dh, 65);
  if (!auth || !p256dh || p256dh[0] !== 4) return null;
  try { ECDH.convertKey(p256dh, 'prime256v1'); } catch { return null; }
  const expiry = sub.expirationTime;
  if (expiry !== undefined && expiry !== null && (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry <= Date.now())) return null;
  return { endpoint: sub.endpoint, expirationTime: expiry as number | null | undefined, keys: { auth: auth.toString('base64url'), p256dh: p256dh.toString('base64url') } };
}

export function validGroup(value: string): boolean {
  return Boolean(value && value.length <= 60 && /^[\p{L}\p{N}\s._-]+$/u.test(value));
}
