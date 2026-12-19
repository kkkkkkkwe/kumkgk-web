import { AiServiceError, generateAiReply, validateAiRequest } from '../server/aiService.js';
import { clientIp, consumeLocalLimit, getHeader, type RequestLike } from '../server/requestSecurity.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}

const MAX_BODY_BYTES = 2_600_000;

function readLargeJsonBody(body: unknown): Record<string, unknown> | null {
  try {
    if (typeof body === 'string') {
      if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return null;
      const parsed: unknown = JSON.parse(body);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Record<string, unknown>;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isAllowedAiOrigin(req: RequestLike): boolean {
  const contentType = getHeader(req.headers, 'content-type');
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) return false;

  if (getHeader(req.headers, 'sec-fetch-site') === 'cross-site') return false;

  const origin = getHeader(req.headers, 'origin');
  if (!origin) {
    // Allow native Android app requests that do not send a browser Origin header.
    return getHeader(req.headers, 'x-kgk-client').toLowerCase() === 'android';
  }

  const forwardedHost = process.env.VERCEL === '1'
    ? ''
    : getHeader(req.headers, 'x-forwarded-host').split(',')[0]?.trim();
  const host = forwardedHost || getHeader(req.headers, 'host');
  if (!host) return false;

  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if ((req.method || '').toUpperCase() !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }

  if (!isAllowedAiOrigin(req)) {
    res.status(403).json({ error: 'Запрос с другого сайта запрещён.' });
    return;
  }

  const ip = clientIp(req);
  if (!consumeLocalLimit(`ai-min:${ip}`, 10, 60) || !consumeLocalLimit(`ai-hour:${ip}`, 45, 3600)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Слишком много запросов к ИИ. Подождите немного и попробуйте снова.' });
    return;
  }

  try {
    const body = readLargeJsonBody(req.body);
    const input = validateAiRequest(body);
    const result = await generateAiReply(input);
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof AiServiceError) {
      if (err.status === 429) res.setHeader('Retry-After', '60');
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: 'Не удалось обработать запрос к ИИ. Попробуйте позже.' });
  }
}
