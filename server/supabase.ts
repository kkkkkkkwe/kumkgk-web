export function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) throw new Error('Не настроено хранилище уведомлений: добавьте SUPABASE_URL и SUPABASE_SECRET_KEY в Vercel.');
  return { url, key };
}

export async function supabaseFetch(path: string, init: RequestInit = {}) {
  const { url, key } = supabaseConfig();
  // New Supabase sb_secret_* keys are opaque API keys, not JWTs.
  // Send them only via `apikey`; a Bearer header would cause Invalid JWT.
  // Keep the Authorization header only for legacy service_role JWT keys.
  const authHeaders = key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` };
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      'Content-Type': 'application/json',
      ...authHeaders,
      ...(init.headers || {}),
    },
  });
  return response;
}
