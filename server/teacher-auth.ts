import {
  createTeacherSessionToken,
  expiredSessionCookie,
  getHeader,
  getTeacherSession,
  isSameOrigin,
  isSecureRequest,
  sessionCookie,
  verifyTeacherCode,
  type RequestLike,
} from '../server/teacherAuth.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void; end: () => void };
}

const attempts = new Map<string, { count: number; resetAt: number }>();

function readBody(body: unknown): Record<string, unknown> {
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return {}; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const method = (req.method || 'GET').toUpperCase();
  if (!isSameOrigin(req)) {
    res.status(403).json({ error: 'Запрос с другого сайта запрещён.' });
    return;
  }

  if (method === 'GET') {
    const session = getTeacherSession(req);
    res.status(200).json(session ? { authenticated: true, teacher: session.teacher, expiresAt: session.expiresAt } : { authenticated: false });
    return;
  }

  if (method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }

  const body = readBody(req.body);
  const action = body.action;
  const secure = isSecureRequest(req);

  if (action === 'logout') {
    res.setHeader('Set-Cookie', expiredSessionCookie(secure));
    res.status(200).json({ authenticated: false });
    return;
  }

  if (action !== 'login' || typeof body.teacher !== 'string' || typeof body.code !== 'string') {
    res.status(400).json({ error: 'Укажите преподавателя и персональный код.' });
    return;
  }

  const forwarded = getHeader(req.headers, 'x-forwarded-for');
  const ip = (forwarded.split(',')[0] || getHeader(req.headers, 'x-real-ip') || 'unknown').trim();
  const now = Date.now();
  const current = attempts.get(ip);
  if (attempts.size > 1000) {
    for (const [key, value] of attempts) if (value.resetAt <= now) attempts.delete(key);
  }
  if (!current || current.resetAt <= now) attempts.set(ip, { count: 1, resetAt: now + 60_000 });
  else {
    current.count += 1;
    if (current.count > 10) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'Слишком много попыток. Попробуйте через минуту.' });
      return;
    }
  }

  try {
    if (!verifyTeacherCode(body.teacher, body.code)) {
      res.status(401).json({ error: 'Неверное имя преподавателя или персональный код.' });
      return;
    }
    const token = createTeacherSessionToken(body.teacher);
    res.setHeader('Set-Cookie', sessionCookie(token, secure));
    res.status(200).json({ authenticated: true, teacher: body.teacher, expiresIn: 12 * 60 * 60 });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : 'Вход преподавателя пока не настроен.' });
  }
}
