import * as webpush from 'web-push';
import { getTeacherSession, normalizeGroupName, normalizeTeacherName } from '../server/teacherAuth.js';
import { clientIp, consumeLocalLimit, isSameOrigin, readBody, type RequestLike } from '../server/requestSecurity.js';
import { consumeLimit, equalFilter, filteredPath, supabaseFetch } from '../server/supabase.js';
import { validateSubscription, validGroup } from '../server/pushSecurity.js';
import { getSchedule } from '../server/scheduleService.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}
interface LessonSlot { pairNumber?: number; isEmpty?: boolean; teachers?: string[]; }
interface Row { endpoint: string; updated_at: string; subscription: unknown; }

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
  if (!consumeLocalLimit('announcement-local:' + clientIp(req), 60, 60)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Слишком много запросов. Попробуйте позже.' });
    return;
  }
  try {
    const session = await getTeacherSession(req);
    if (!session) {
      res.status(401).json({ error: 'Сессия преподавателя закончилась. Войдите заново.' });
      return;
    }
    const body = readBody(req.body);
    const groupInput = typeof body?.group === 'string' ? body.group.trim() : '';
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const pair = body?.pairNumber;
    if (!validGroup(groupInput) || typeof pair !== 'number' || !Number.isInteger(pair) || pair < 0 || pair > 20 || message.length < 3 || message.length > 280) {
      res.status(400).json({ error: 'Выберите группу и пару, введите сообщение от 3 до 280 символов.' });
      return;
    }
    if (!await consumeLimit('announcement:' + session.teacher, 15, 600)) {
      res.setHeader('Retry-After', '600');
      res.status(429).json({ error: 'Слишком много сообщений. Попробуйте позже.' });
      return;
    }
    const schedule = await getSchedule() as { groups: Record<string, LessonSlot[]> };
    const group = Object.keys(schedule.groups).find(name => normalizeGroupName(name) === normalizeGroupName(groupInput));
    const lesson = group && schedule.groups[group].find(slot =>
      slot.pairNumber === pair && !slot.isEmpty && slot.teachers?.some(name => normalizeTeacherName(name) === normalizeTeacherName(session.teacher)),
    );
    if (!group || !validGroup(group) || !lesson) {
      res.status(403).json({ error: 'У вас нет такой пары с выбранной группой в актуальном расписании.' });
      return;
    }
    if (!await consumeLimit('announcement-group:' + session.teacher + ':' + group, 3, 300)) {
      res.setHeader('Retry-After', '300');
      res.status(429).json({ error: 'Слишком много сообщений для группы. Попробуйте позже.' });
      return;
    }
    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) throw new Error('Push unavailable');
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    const response = await supabaseFetch(filteredPath('kgk_push_subscriptions', {
      select: 'endpoint,subscription,updated_at', group_name: equalFilter(group), limit: '300', order: 'updated_at.desc',
    }));
    if (!response.ok) throw new Error('Storage unavailable');
    const subscriptions = await response.json() as Row[];
    const payload = JSON.stringify({
      title: `Сообщение от ${session.teacher}`, body: message,
      url: `/?group=${encodeURIComponent(group)}`, tag: `kgk-teacher-${normalizeGroupName(group)}-${pair}`,
    });
    let sent = 0, expired = 0, failed = 0;
    async function send(row: Row) {
      // Validate historical rows too; the database might contain subscriptions from older releases.
      const sub = validateSubscription(row.subscription);
      if (!sub || sub.endpoint !== row.endpoint) { failed++; return; }
      try {
        await webpush.sendNotification(sub, payload, { TTL: 12 * 60 * 60, timeout: 5000 });
        sent++;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expired++;
          try {
            await supabaseFetch(filteredPath('kgk_push_subscriptions', {
              endpoint: equalFilter(row.endpoint), updated_at: equalFilter(row.updated_at),
            }), { method: 'DELETE' });
          } catch { /* Delivery result is still valid. */ }
        } else failed++;
      }
    }
    // Bound the number of simultaneous outgoing requests.
    for (let i = 0; i < subscriptions.length; i += 30) {
      await Promise.all(subscriptions.slice(i, i + 30).map(send));
    }
    res.status(200).json({ success: true, sent, expired, failed, message: sent
      ? `Push-сервис принял сообщение для ${sent} устройств группы ${group}.${failed ? ` Ошибок отправки: ${failed}.` : ''}`
      : 'Нет активных получателей или отправка не удалась.' });
  } catch {
    res.status(503).json({ error: 'Не удалось отправить уведомление. Попробуйте позже.' });
  }
}
