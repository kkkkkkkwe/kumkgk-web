import webpush from 'web-push';
import {
  getTeacherSession,
  isSameOrigin,
  normalizeGroupName,
  normalizeTeacherName,
  type RequestLike,
} from '../server/teacherAuth.js';
import { supabaseFetch } from '../server/supabase.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}
interface LessonSlot { pairNumber?: number; isEmpty?: boolean; teachers?: string[]; }
interface StoredPushSubscription { endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string } }

// Use the stable production URL that is also opened by students and teachers.
const SCHEDULE_API_URL = 'https://kumkgk-web.vercel.app/api/schedule';

function readBody(body: unknown): Record<string, unknown> {
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return {}; } }
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if ((req.method || '').toUpperCase() !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }
  if (!isSameOrigin(req)) {
    res.status(403).json({ error: 'Запрос с другого сайта запрещён.' });
    return;
  }
  const session = getTeacherSession(req);
  if (!session) {
    res.status(401).json({ error: 'Сессия преподавателя закончилась. Войдите по персональному коду заново.' });
    return;
  }

  const body = readBody(req.body);
  const groupInput = typeof body.group === 'string' ? body.group.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const pairNumber = body.pairNumber;
  if (!groupInput || groupInput.length > 60 || !Number.isInteger(pairNumber) || (pairNumber as number) < 0 || (pairNumber as number) > 20) {
    res.status(400).json({ error: 'Выберите группу и пару из своего расписания.' });
    return;
  }
  if (message.length < 3 || message.length > 280) {
    res.status(400).json({ error: 'Сообщение должно содержать от 3 до 280 символов.' });
    return;
  }

  try {
    const scheduleResponse = await fetch(SCHEDULE_API_URL, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!scheduleResponse.ok) {
      const details = (await scheduleResponse.text()).replace(/\s+/g, ' ').slice(0, 180);
      throw new Error(`Не удалось проверить расписание (HTTP ${scheduleResponse.status}). ${details}`);
    }
    const schedule = await scheduleResponse.json() as { groups?: Record<string, LessonSlot[]> };
    if (!schedule || !schedule.groups || typeof schedule.groups !== 'object') {
      throw new Error('Сервис расписания вернул данные в неожиданном формате.');
    }
    const group = Object.keys(schedule.groups).find((name) => normalizeGroupName(name) === normalizeGroupName(groupInput));
    if (!group) {
      res.status(403).json({ error: 'Группа не найдена в текущем расписании.' });
      return;
    }
    const lesson = (schedule.groups[group] || []).find((slot) =>
      slot.pairNumber === pairNumber && !slot.isEmpty && Array.isArray(slot.teachers) &&
      slot.teachers.some((name) => normalizeTeacherName(name) === normalizeTeacherName(session.teacher)),
    );
    if (!lesson) {
      res.status(403).json({ error: 'Отправка запрещена: у вас нет этой пары с выбранной группой в актуальном расписании.' });
      return;
    }

    const publicKey = process.env.VAPID_PUBLIC_KEY || '';
    const privateKey = process.env.VAPID_PRIVATE_KEY || '';
    const subject = process.env.VAPID_SUBJECT || '';
    if (!publicKey || !privateKey || !subject) {
      res.status(503).json({ error: 'Push-сервис не настроен: добавьте VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY и VAPID_SUBJECT в Vercel.' });
      return;
    }
    webpush.setVapidDetails(subject, publicKey, privateKey);

    const query = `kgk_push_subscriptions?select=endpoint,subscription&group_name=eq.${encodeURIComponent(group)}`;
    const subscriptionsResponse = await supabaseFetch(query, { method: 'GET' });
    if (!subscriptionsResponse.ok) throw new Error(`Не удалось получить подписки группы (${subscriptionsResponse.status}).`);
    const subscriptions = await subscriptionsResponse.json() as Array<{ endpoint: string; subscription: StoredPushSubscription }>;

    if (!subscriptions.length) {
      res.status(200).json({ success: true, sent: 0, message: `Сообщение подготовлено, но пока никто из группы ${group} не включил push-уведомления.` });
      return;
    }

    const payload = JSON.stringify({
      title: `Сообщение от ${session.teacher}`,
      body: message,
      url: `/?group=${encodeURIComponent(group)}`,
      tag: `kgk-teacher-${normalizeGroupName(group)}-${String(pairNumber)}`,
    });
    let sent = 0;
    let expired = 0;
    let failed = 0;
    await Promise.all(subscriptions.map(async (row) => {
      try {
        await webpush.sendNotification(row.subscription, payload, { TTL: 60 * 60 * 12 });
        sent += 1;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expired += 1;
          await supabaseFetch(`kgk_push_subscriptions?endpoint=eq.${encodeURIComponent(row.endpoint)}`, { method: 'DELETE' });
        } else {
          failed += 1;
        }
      }
    }));
    res.status(200).json({ success: true, sent, expired, failed, message: sent > 0 ? `Уведомление отправлено в группу ${group}: доставлено на ${sent} устройств${failed ? `, не удалось отправить на ${failed}.` : '.'}` : `У группы ${group} пока нет активных получателей.` });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : 'Не удалось отправить уведомление.' });
  }
}
