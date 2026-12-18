import {
  createTeacherSessionToken, expiredSessionCookie, getTeacherSession, knownTeacher,
  revokeTeacherSession, sessionCookie, verifyTeacherCode, TEACHER_SESSION_SECONDS,
} from '../server/teacherAuth.js';
import { clientIp, consumeLocalLimit, isSameOrigin, isSecureRequest, readBody, type RequestLike } from '../server/requestSecurity.js';
import { consumeLimit } from '../server/supabase.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }
  if (!isSameOrigin(req)) {
    res.status(403).json({ error: 'Запрос с другого сайта запрещён.' });
    return;
  }
  if (!consumeLocalLimit('auth-local:' + clientIp(req), 80, 60)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Слишком много запросов. Попробуйте позже.' });
    return;
  }
  try {
    if (method === 'GET') {
      const session = await getTeacherSession(req);
      res.status(200).json(session ? { authenticated: true, teacher: session.teacher, expiresAt: session.expiresAt } : { authenticated: false });
      return;
    }
    const body = readBody(req.body);
    const secure = isSecureRequest(req);
    if (body?.action === 'logout') {
      await revokeTeacherSession(req);
      res.setHeader('Set-Cookie', expiredSessionCookie(secure));
      res.status(200).json({ authenticated: false });
      return;
    }
    if (body?.action !== 'login' || typeof body.teacher !== 'string' || body.teacher.length > 100 || typeof body.code !== 'string' || body.code.length > 64) {
      res.status(400).json({ error: 'Укажите преподавателя и персональный код.' });
      return;
    }
    const account = knownTeacher(body.teacher) ? body.teacher : 'unknown';
    if (!await consumeLimit('login-ip:' + clientIp(req), 15, 300) ||
        !await consumeLimit('login-account:' + account, 25, 900)) {
      res.setHeader('Retry-After', '900');
      res.status(429).json({ error: 'Слишком много попыток. Попробуйте позже.' });
      return;
    }
    if (!verifyTeacherCode(body.teacher, body.code)) {
      res.status(401).json({ error: 'Неверное имя преподавателя или персональный код.' });
      return;
    }
    await revokeTeacherSession(req);
    const token = await createTeacherSessionToken(body.teacher);
    res.setHeader('Set-Cookie', sessionCookie(token, secure));
    res.status(200).json({ authenticated: true, teacher: body.teacher, expiresIn: TEACHER_SESSION_SECONDS });
  } catch {
    res.status(503).json({ error: 'Вход преподавателя временно недоступен.' });
  }
}
