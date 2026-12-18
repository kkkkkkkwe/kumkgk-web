import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import schedule from './api/schedule.js';
import teacherAuth from './api/teacher-auth.js';
import pushConfig from './api/push-config.js';
import pushSubscribe from './api/push-subscribe.js';
import teacherAnnouncement from './api/teacher-announcement.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const isProd = process.env.NODE_ENV === 'production';
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  }
  next();
});
app.use('/api', express.json({ limit: '16kb' }));
for (const [route, handler] of Object.entries({
  schedule, 'teacher-auth': teacherAuth, 'push-config': pushConfig,
  'push-subscribe': pushSubscribe, 'teacher-announcement': teacherAnnouncement,
})) app.all('/api/' + route, async (req, res, next) => {
  try { await handler(req as never, res as never); } catch (error) { next(error); }
});
app.use('/api', (_req, res) => { res.status(404).json({ error: 'Не найдено.' }); });
app.use('/api', (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(400).json({ error: 'Некорректный запрос.' });
});
if (isProd) {
  app.use(express.static(path.join(root, 'dist'), { dotfiles: 'deny' }));
  app.get('*', (_req, res) => { res.sendFile(path.join(root, 'dist', 'index.html')); });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}
app.listen(Number(process.env.PORT || 3000), process.env.HOST || (isProd ? '0.0.0.0' : '127.0.0.1'));
