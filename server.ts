import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface BellPeriod {
  pairNumber: number;
  timeSpan: string;
  halves: string[];
  label: string;
}

interface LessonSlot {
  pairNumber: number;
  timeSpan: string;
  halves: string[];
  title: string;
  teachers: string[];
  details: string[];
  room: string;
  building: string;
  rawRoom: string;
  isEmpty: boolean;
  isCustomTime: boolean;
  label: string;
}

interface ColumnMeta {
  colIndex: number;
  pairNumber: number;
  label: string;
  isSpacer: boolean;
}

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

const WEEKDAYS = [
  'воскресенье', 'понедельник', 'вторник', 'среда',
  'четверг', 'пятница', 'суббота',
];

const DEFAULT_BELLS: BellPeriod[] = [
  { pairNumber: 1, timeSpan: '08:30–10:05', halves: ['08:30–09:15', '09:20–10:05'], label: '1 пара' },
  { pairNumber: 2, timeSpan: '10:15–11:50', halves: ['10:15–11:00', '11:05–11:50'], label: '2 пара' },
  { pairNumber: 3, timeSpan: '12:30–14:05', halves: ['12:30–13:15', '13:20–14:05'], label: '3 пара' },
  { pairNumber: 4, timeSpan: '14:15–15:50', halves: ['14:15–15:00', '15:05–15:50'], label: '4 пара' },
  { pairNumber: 5, timeSpan: '16:00–17:35', halves: ['16:00–16:45', '16:50–17:35'], label: '5 пара' },
];

function decodeEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\u00A0/g, ' ');
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLines(cellHtml: string): string[] {
  const withBreaks = cellHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n');
  return decodeEntities(withBreaks.replace(/<[^>]+>/g, ' '))
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const rangeRe = /(\d{1,2})[.:]\s*(\d{2})\s*[-–—]\s*(\d{1,2})[.:]\s*(\d{2})/g;

function extractTimeRanges(text: string): { timeSpan: string; halves: string[] } {
  const halves: string[] = [];
  const allTimes: string[] = [];
  for (const match of text.matchAll(rangeRe)) {
    const start = `${match[1].padStart(2, '0')}:${match[2]}`;
    const end = `${match[3].padStart(2, '0')}:${match[4]}`;
    halves.push(`${start}–${end}`);
    allTimes.push(start, end);
  }
  if (allTimes.length >= 2) {
    return { timeSpan: `${allTimes[0]}–${allTimes[allTimes.length - 1]}`, halves };
  }
  return { timeSpan: '', halves: [] };
}

function parseRoomAndBuilding(raw: string): {
  room: string;
  building: string;
  rawRoom: string;
  cleanedText: string;
} {
  let working = raw;
  let building = '';
  let room = '';
  const rawParts: string[] = [];

  const bRe = /корп(?:ус)?\.?\s*(\d+)/i;
  const bMatch = bRe.exec(working);
  if (bMatch) {
    building = `Корпус ${bMatch[1]}`;
    rawParts.push(bMatch[0].trim());
    working = working.replace(bRe, ' ');
  }

  const aRe = /ауд(?:итория)?\.?\s*([0-9а-яёa-z/-]+)/i;
  const aMatch = aRe.exec(working);
  if (aMatch) {
    room = `Ауд. ${aMatch[1]}`;
    rawParts.unshift(aMatch[0].trim());
    working = working.replace(aRe, ' ');
  } else {
    const sRe = /(стол(?:овая)?\.?|спорт\.?\s*зал|акт\.?\s*зал|мастерск(?:ая|ие|их)?\.?|библиот(?:ека)?\.?|дистант|лаб(?:оратория)?\.?\s*\d*)/i;
    const sMatch = sRe.exec(working);
    if (sMatch) {
      const token = sMatch[1].trim();
      const lower = token.toLowerCase();
      if (lower.startsWith('стол')) room = 'Столовая';
      else if (lower.startsWith('мастерские') || lower.startsWith('мастерских')) room = 'Мастерские';
      else if (lower.startsWith('мастерск')) room = 'Мастерская';
      else if (lower.startsWith('спорт')) room = 'Спортзал';
      else if (lower.startsWith('акт')) room = 'Актовый зал';
      else if (lower.startsWith('библиот')) room = 'Библиотека';
      else room = token;
      rawParts.unshift(token);
      working = working.replace(sRe, ' ');
    }
  }

  const joined = [room, building].filter(Boolean).join(' · ');
  const rawRoom = joined || rawParts.join(' ').trim();
  const cleanedText = working
    .replace(/\s+/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();

  return { room, building, rawRoom, cleanedText };
}

function extractTeachers(text: string): { teachers: string[]; cleaned: string } {
  const teachers: string[] = [];
  const tRe = /([А-ЯЁ][а-яё-]{2,})\s*([А-ЯЁ])\.\s*([А-ЯЁ])\.?|([А-ЯЁ][а-яё-]{2,})\s+([А-ЯЁ])([А-ЯЁ])\.?(?=\s|$|,)|([А-ЯЁ][а-яё-]{2,})\s+([А-ЯЁ])\.(?=\s|$|,)/g;
  const working = text.replace(tRe, (_, s1, i1, i2, s2, j1, j2, s3, k1) => {
    if (s1) teachers.push(i2 ? `${s1} ${i1}.${i2}.` : `${s1} ${i1}.`);
    else if (s2) teachers.push(`${s2} ${j1}.${j2}.`);
    else if (s3) teachers.push(`${s3} ${k1}.`);
    return ' ';
  });
  const cleaned = working
    .replace(/\s+/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();
  return { teachers, cleaned };
}

function normGroup(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase();
}

function parseScheduleHtml(html: string) {
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const bodyText = stripTags(bodyMatch ? bodyMatch[1] : html);

  let dateIso: string | null = null;
  let dateText = '';
  let weekdayText = '';

  const dateMatch = /на\s+(\d{1,2})\s+([а-яё]+)\s+(\d{4})(?:\s*г\.?)?(?:\s+([а-яё]+))?/i.exec(bodyText);
  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const monthName = dateMatch[2].toLowerCase();
    const year = Number(dateMatch[3]);
    const mi = MONTHS.indexOf(monthName);
    if (day && year && mi >= 0) {
      const mm = String(mi + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      dateIso = `${year}-${mm}-${dd}`;
      const d = new Date(Date.UTC(year, mi, day));
      weekdayText = WEEKDAYS[d.getUTCDay()] ?? '';
      dateText = `${dd} ${monthName} ${year} г.`;
    } else {
      dateText = dateMatch[0].replace(/^на\s+/i, '').trim();
    }
    if (!weekdayText && dateMatch[4]) {
      weekdayText = dateMatch[4].toLowerCase();
    }
  }

  const tables = html.match(/<table[^>]*>[\s\S]*?<\/table>/gi) ?? [];
  const tableHtml = tables.find((t) => stripTags(t).includes('1 пара'));
  if (!tableHtml) {
    return { dateIso, dateText, weekdayText, bells: DEFAULT_BELLS, groups: {} };
  }

  const rows = tableHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const bells: BellPeriod[] = [];
  let columnMetas: ColumnMeta[] = [];
  const groups: Record<string, LessonSlot[]> = {};
  const dashRe = /^[-–—.\s]*$/;

  for (const rowHtml of rows) {
    const cellMatches = [...rowHtml.matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi)];
    if (cellMatches.length < 2) continue;

    const firstCellText = stripTags(cellMatches[0][2]);
    if (!firstCellText || firstCellText.toLowerCase() === 'группа') {
      const nextMetas: ColumnMeta[] = [];
      let nextAutoPair = 1;
      for (let i = 1; i < cellMatches.length; i++) {
        const txt = stripTags(cellMatches[i][2]);
        const pm = /(\d+)\s*пара/i.exec(txt);
        if (/класс/i.test(txt)) {
          nextMetas.push({ colIndex: i, pairNumber: 0, label: 'Классный час', isSpacer: false });
        } else if (pm) {
          const num = Number(pm[1]);
          nextAutoPair = Math.max(nextAutoPair, num + 1);
          nextMetas.push({ colIndex: i, pairNumber: num, label: `${num} пара`, isSpacer: false });
        } else if (!txt || dashRe.test(txt)) {
          nextMetas.push({ colIndex: i, pairNumber: -1, label: '', isSpacer: true });
        } else {
          const num = nextAutoPair++;
          nextMetas.push({ colIndex: i, pairNumber: num, label: txt, isSpacer: false });
        }
      }
      columnMetas = nextMetas;
      continue;
    }

    if (firstCellText.toLowerCase() === 'время') {
      bells.length = 0;
      const activeCols = columnMetas.length > 0
        ? columnMetas.filter((m) => !m.isSpacer)
        : cellMatches.slice(1).map((_, idx) => ({
            colIndex: idx + 1,
            pairNumber: idx + 1,
            label: `${idx + 1} пара`,
            isSpacer: false,
          }));

      for (const meta of activeCols) {
        const cell = cellMatches[meta.colIndex]?.[2] ?? '';
        const lines = extractLines(cell);
        const { timeSpan, halves } = extractTimeRanges(lines.join(' '));
        const fallback = meta.pairNumber > 0
          ? DEFAULT_BELLS.find((b) => b.pairNumber === meta.pairNumber)
          : undefined;
        bells.push({
          pairNumber: meta.pairNumber,
          timeSpan: timeSpan || fallback?.timeSpan || '',
          halves: halves.length > 0 ? halves : (fallback?.halves ?? []),
          label: meta.label || fallback?.label || '',
        });
      }
      continue;
    }

    const groupName = normGroup(firstCellText);
    if (!groupName) continue;

    const activeCols = columnMetas.length > 0
      ? columnMetas.filter((m) => !m.isSpacer)
      : cellMatches.slice(1).map((_, idx) => ({
          colIndex: idx + 1,
          pairNumber: idx + 1,
          label: `${idx + 1} пара`,
          isSpacer: false,
        }));

    const slots: LessonSlot[] = [];
    for (const meta of activeCols) {
      const bell = bells.find((b) => b.pairNumber === meta.pairNumber)
        ?? (meta.pairNumber > 0 ? DEFAULT_BELLS.find((b) => b.pairNumber === meta.pairNumber) : undefined);
      const cellHtml = cellMatches[meta.colIndex]?.[2] ?? '';
      const lines = extractLines(cellHtml);
      const rawJoined = lines.join(' ').trim();
      const slotLabel = meta.label || bell?.label || '';

      if (lines.length === 0 || dashRe.test(rawJoined)) {
        slots.push({
          pairNumber: meta.pairNumber,
          timeSpan: bell?.timeSpan ?? '',
          halves: bell?.halves ?? [],
          title: '',
          teachers: [],
          details: [],
          room: '',
          building: '',
          rawRoom: '',
          isEmpty: true,
          isCustomTime: false,
          label: slotLabel,
        });
        continue;
      }

      const custom = extractTimeRanges(rawJoined);
      const isCustomTime = custom.timeSpan.length > 0;
      const timeSpan = isCustomTime ? custom.timeSpan : (bell?.timeSpan ?? '');
      const halves = isCustomTime ? custom.halves : (bell?.halves ?? []);

      let room = '';
      let building = '';
      let rawRoom = '';
      const teachers: string[] = [];
      const textFragments: string[] = [];

      for (const line of lines) {
        const withoutTime = line.replace(rangeRe, ' ').trim();
        if (!withoutTime) continue;

        const roomParsed = parseRoomAndBuilding(withoutTime);
        if (roomParsed.room && !room) room = roomParsed.room;
        if (roomParsed.building && !building) building = roomParsed.building;
        if (roomParsed.rawRoom && !rawRoom) rawRoom = roomParsed.rawRoom;

        if (roomParsed.cleanedText) {
          const { teachers: foundTeachers, cleaned } = extractTeachers(roomParsed.cleanedText);
          for (const t of foundTeachers) {
            if (!teachers.includes(t)) teachers.push(t);
          }
          if (cleaned && cleaned !== '.') {
            textFragments.push(cleaned);
          }
        }
      }

      const title = textFragments[0] ?? (teachers.length > 0 ? 'Занятие' : rawJoined);
      const details = textFragments.slice(1);
      const combinedRawRoom = rawRoom || [room, building].filter(Boolean).join(' · ');

      slots.push({
        pairNumber: meta.pairNumber,
        timeSpan,
        halves,
        title,
        teachers,
        details,
        room,
        building,
        rawRoom: combinedRawRoom,
        isEmpty: false,
        isCustomTime,
        label: slotLabel,
      });
    }

    groups[groupName] = slots;
  }

  return {
    dateIso,
    dateText,
    weekdayText,
    bells: bells.length > 0 ? bells : DEFAULT_BELLS,
    groups,
  };
}

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.get('/api/schedule', async (_req, res) => {
    try {
      const response = await fetch('https://kumgk.ru/raspisanie-zanyatij', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Android) KumGKSchedule/2.1',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        res.status(502).json({ error: `kumgk.ru вернул HTTP ${response.status}` });
        return;
      }
      const html = await response.text();
      const parsed = parseScheduleHtml(html);
      res.json({ ...parsed, fetchedAtMs: Date.now() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка загрузки kumgk.ru';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/android-files', (_req, res) => {
    const baseDir = path.join(__dirname, 'android-project/app/src/main/java/ru/kumgk/schedule');
    const names = ['Parser.kt', 'Screens.kt', 'MainActivity.kt', 'Theme.kt'];
    const files: Record<string, string> = {};
    for (const name of names) {
      const p = path.join(baseDir, name);
      if (fs.existsSync(p)) {
        files[name] = fs.readFileSync(p, 'utf8');
      }
    }
    res.json({ files });
  });

  app.get('/api/project-zip-b64', (_req, res) => {
    const zipPath = path.join(__dirname, 'public/project.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'project.zip не найден' });
      return;
    }
    const buf = fs.readFileSync(zipPath);
    res.json({
      filename: 'project.zip',
      size: buf.length,
      base64: buf.toString('base64'),
    });
  });

  app.get('/api/web-zip-b64', (_req, res) => {
    const zipPath = path.join(__dirname, 'public/web-vercel.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'web-vercel.zip не найден' });
      return;
    }
    const buf = fs.readFileSync(zipPath);
    res.json({
      filename: 'web-vercel.zip',
      size: buf.length,
      base64: buf.toString('base64'),
    });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(3000, '0.0.0.0', () => {
    console.log('Server running on http://0.0.0.0:3000');
  });
}

startServer();
