import { clientIp, consumeLocalLimit, isSameOrigin, readBody, type RequestLike } from '../server/requestSecurity.js';
import { normalizeGroupName } from '../server/teacherAuth.js';
import { consumeLimit, supabaseFetch } from '../server/supabase.js';
import { validateSubscription, validGroup } from '../server/pushSecurity.js';
import { getSchedule } from '../server/scheduleService.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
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
  const body = readBody(req.body);
  const groupInput = typeof body?.group === 'string' ? body.group.trim() : '';
  const subscription = validateSubscription(body?.subscription);
  if (!validGroup(groupInput) || !subscription) {
    res.status(400).json({ error: 'Проверьте группу и поддержку push-уведомлений браузером.' });
    return;
  }
  if (!consumeLocalLimit('subscribe-local:' + clientIp(req), 60, 60)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Слишком много запросов. Попробуйте позже.' });
    return;
  }
  try {
    if (!await consumeLimit('subscribe-ip:' + clientIp(req), 30, 600) ||
        !await consumeLimit('subscribe-endpoint:' + subscription.endpoint, 10, 600)) {
      res.setHeader('Retry-After', '600');
      res.status(429).json({ error: 'Слишком много запросов. Попробуйте позже.' });
      return;
    }
    const schedule = await getSchedule();
    const group = Object.keys(schedule.groups || {}).find(name => normalizeGroupName(name) === normalizeGroupName(groupInput));
    if (!group || !validGroup(group)) {
      res.status(400).json({ error: 'Такой группы нет в текущем расписании.' });
      return;
    }
    const response = await supabaseFetch('rpc/kgk_save_subscription', {
      method: 'POST', body: JSON.stringify({ p_endpoint: subscription.endpoint, p_group: group, p_subscription: subscription }),
    });
    if (!response.ok) throw new Error('Storage unavailable');
    if (await response.json() !== true) {
      res.status(409).json({ error: 'Не удалось сохранить подписку. Попробуйте создать новую подписку в браузере.' });
      return;
    }
    res.status(200).json({ success: true, group });
  } catch {
    res.status(503).json({ error: 'Не удалось включить уведомления. Попробуйте позже.' });
  }
}
