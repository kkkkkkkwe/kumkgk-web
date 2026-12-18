import { createHash } from 'node:crypto';

export function supabaseConfig() {
  const url = new URL(process.env.SUPABASE_URL || '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !key) {
    throw new Error('Invalid storage configuration');
  }
  return { url: url.origin, key };
}

export async function supabaseFetch(path: string, init: RequestInit = {}) {
  const { url, key } = supabaseConfig();
  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  headers.set('Content-Type', 'application/json');
  if (!key.startsWith('sb_secret_')) headers.set('Authorization', `Bearer ${key}`);
  return fetch(`${url}/rest/v1/${path}`, {
    ...init, headers, redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store',
  });
}

// Quote PostgREST filter values; URL encoding alone does not escape its grammar.
export function equalFilter(value: string): string {
  return 'eq."' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function filteredPath(table: string, params: Record<string, string>): string {
  return `${table}?${new URLSearchParams(params)}`;
}

export async function consumeLimit(key: string, limit: number, seconds: number): Promise<boolean> {
  const response = await supabaseFetch('rpc/kgk_consume_limit', {
    method: 'POST',
    body: JSON.stringify({ p_key: createHash('sha256').update(key).digest('hex'), p_limit: limit, p_seconds: seconds }),
  });
  if (!response.ok) throw new Error('Rate limiter unavailable');
  const result = await response.json();
  if (typeof result !== 'boolean') throw new Error('Invalid rate limit response');
  return result;
}
