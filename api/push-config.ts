interface RequestLike { method?: string; }
interface ResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (data: unknown) => void };
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Метод не поддерживается.' });
    return;
  }
  const publicKey = process.env.VAPID_PUBLIC_KEY || '';
  if (!publicKey) {
    res.status(503).json({ error: 'Push-уведомления пока не настроены администратором.' });
    return;
  }
  res.status(200).json({ publicKey });
}
