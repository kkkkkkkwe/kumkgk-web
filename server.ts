import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import schedule from './api/schedule.js';
import teacherAuth from './api/teacher-auth.js';
import pushConfig from './api/push-config.js';
import pushSubscribe from './api/push-subscribe.js';
import teacherAnnouncement from './api/teacher-announcement.js';
import aiHandler from './api/ai.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const isProd = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
    );
  }
  next();
});

// Higher JSON limit strictly for AI image uploads (compressed JPEG/PNG/WebP up to 1.5 MB binary)
app.post('/api/ai', express.json({ limit: '2.5mb' }), async (req, res, next) => {
  try {
    await aiHandler(req as never, res as never);
  } catch (error) {
    next(error);
  }
});

app.use('/api', express.json({ limit: '16kb' }));

for (const [route, handler] of Object.entries({
  schedule,
  'teacher-auth': teacherAuth,
  'push-config': pushConfig,
  'push-subscribe': pushSubscribe,
  'teacher-announcement': teacherAnnouncement,
  ai: aiHandler,
})) {
  app.all('/api/' + route, async (req, res, next) => {
    try {
      await handler(req as never, res as never);
    } catch (error) {
      next(error);
    }
  });
}

if (!isProd) {
  app.get('/api/project-zip-b64', (_req, res) => {
    const zipPath = path.join(root, 'public', 'project.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'project.zip не найден' });
      return;
    }
    const buf = fs.readFileSync(zipPath);
    res.json({ filename: 'project.zip', size: buf.length, base64: buf.toString('base64') });
  });

  app.get('/api/web-zip-b64', (_req, res) => {
    const zipPath = path.join(root, 'public', 'web-vercel.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'web-vercel.zip не найден' });
      return;
    }
    const buf = fs.readFileSync(zipPath);
    res.json({ filename: 'web-vercel.zip', size: buf.length, base64: buf.toString('base64') });
  });
}

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Не найдено.' });
});

app.use('/api', (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(400).json({ error: 'Некорректный запрос.' });
});

if (isProd) {
  app.use((req, res, next) => {
    const reqPath = req.path.toLowerCase();
    if (reqPath.endsWith('.zip') || reqPath.startsWith('/assets/aistudio')) {
      res.status(404).end();
      return;
    }
    next();
  });
}

app.use(express.static(path.join(root, 'public'), { dotfiles: 'deny' }));

if (isProd) {
  app.use(express.static(path.join(root, 'dist'), { dotfiles: 'deny' }));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(root, 'dist', 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
  console.log('Server running on http://0.0.0.0:3000');
});
