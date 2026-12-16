import { getPublicBaseUrl, getHeader, isSameOrigin, type RequestLike } from '../server/teacherAuth.js';
import { supabaseFetch } from '../server/supabase.js';

interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}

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

  const body = readBody(req.body);
  const groupInput = typeof body.group === 'string' ? body.group.trim() : '';
  const subscription = body.subscription;
  if (!groupInput || groupInput.length > 60 || !/^[\p{L}\p{N}\s._-]+$/u.test(groupInput)) {
    res.status(400).json({ error: 'Выберите корректную учебную группу.' });
    return;
  }
  if (!subscription || typeof subscription !== 'object' || Array.isArray(subscription)) {
    res.status(400).json({ error: 'Подписка браузера не получена.' });
    return;
  }
  const sub = subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://') || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string') {
    res.status(400).json({ error: 'Подписка браузера имеет неверный формат.' });
    return;
  }

  try {
    const base = getPublicBaseUrl(req);
    const scheduleResponse = await fetch(`${base}/api/schedule`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!scheduleResponse.ok) throw new Error('Не удалось проверить актуальный список групп.');
    const schedule = await scheduleResponse.json() as { groups?: Record<string, unknown> };
    const group = Object.keys(schedule.groups || {}).find((name) => name.replace(/\s+/g, '').toLocaleUpperCase('ru') === groupInput.replace(/\s+/g, '').toLocaleUpperCase('ru'));
    if (!group) {
      res.status(400).json({ error: 'Такой группы нет в текущем расписании.' });
      return;
    }

    const saved = await supabaseFetch('kgk_push_subscriptions?on_conflict=endpoint', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ endpoint: sub.endpoint, group_name: group, subscription: sub, updated_at: new Date().toISOString() }),
    });
    if (!saved.ok) {
      const details = await saved.text();
      throw new Error(`Не удалось сохранить подписку (${saved.status}): ${details.slice(0, 240)}`);
    }
    res.status(200).json({ success: true, group });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : 'Не удалось включить уведомления.' });
  }
}
