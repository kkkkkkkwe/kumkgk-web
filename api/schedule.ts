import { getSchedule } from '../server/scheduleService.js';
import { clientIp, consumeLocalLimit, isSameOrigin, type RequestLike } from '../server/requestSecurity.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void; end: () => void };
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }
  if (!isSameOrigin(req)) {
    res.status(403).json({ error: 'Запрос с другого сайта запрещён.' });
    return;
  }
  if (!consumeLocalLimit('schedule:' + clientIp(req), 60, 60)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Слишком много запросов. Повторите через минуту.' });
    return;
  }
  try {
    const payload = await getSchedule(true);
    if (method === 'HEAD') res.status(200).end();
    else res.status(200).json(payload);
  } catch {
    if (method === 'HEAD') res.status(502).end();
    else res.status(502).json({ error: 'Не удалось загрузить расписание с сайта колледжа.' });
  }
}
