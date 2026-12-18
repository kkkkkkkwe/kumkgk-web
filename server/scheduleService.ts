import { parse } from 'parse5';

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

const UPSTREAM_URL = 'https://kumgk.ru/raspisanie-zanyatij';
const ALLOWED_UPSTREAM_HOSTS = new Set(['kumgk.ru', 'www.kumgk.ru']);
const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024; // 5 MB cap
const CACHE_TTL_MS = 20_000;

let pendingSchedule: Promise<Record<string, unknown>> | null = null;
let cachedSchedule: { payload: Record<string, unknown>; expiresAt: number } | null = null;

interface HtmlNode {
  nodeName: string;
  tagName?: string;
  value?: string;
  childNodes?: HtmlNode[];
}
function descendants(root: HtmlNode, tag: string, limit: number, stopAt?: string): HtmlNode[] {
  const found: HtmlNode[] = [];
  const stack = [...(root.childNodes ?? [])].reverse();
  while (stack.length && found.length < limit) {
    const node = stack.pop()!;
    if (node.tagName === tag) found.push(node);
    if (node.tagName === stopAt || ['script', 'style', 'template'].includes(node.tagName ?? '')) continue;
    const children = node.childNodes ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return found;
}
function nodeText(root: HtmlNode | undefined, max = 4096): string {
  if (!root) return '';
  const stack: (HtmlNode | string)[] = [root];
  const parts: string[] = [];
  let length = 0;
  while (stack.length && length < max) {
    const item = stack.pop()!;
    if (typeof item === 'string') { parts.push(item); length += item.length; continue; }
    if (item.nodeName === '#text') {
      const value = (item.value ?? '').slice(0, max - length);
      parts.push(value, ' '); length += value.length + 1; continue;
    }
    const tag = item.tagName ?? '';
    if (['script', 'style', 'template'].includes(tag)) continue;
    if (['br', 'p', 'div', 'li', 'tr'].includes(tag)) stack.push('\n');
    const children = item.childNodes ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return parts.join('');
}
function stripTags(node: HtmlNode | undefined, max?: number): string {
  return nodeText(node, max).replace(/\s+/g, ' ').trim();
}
function extractLines(node: HtmlNode | undefined): string[] {
  return nodeText(node).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 40);
}

const rangeRe = /(\d{1,2})[.:]\s*(\d{2})\s*[-–—]\s*(\d{1,2})[.:]\s*(\d{2})/g;

function extractTimeRanges(text: string): { timeSpan: string; halves: string[] } {
  const halves: string[] = [];
  const allTimes: string[] = [];
  for (const match of text.matchAll(rangeRe)) {
    if (Number(match[1]) > 23 || Number(match[3]) > 23 || Number(match[2]) > 59 || Number(match[4]) > 59) continue;
    const start = `${match[1].padStart(2, '0')}:${match[2]}`;
    const end = `${match[3].padStart(2, '0')}:${match[4]}`;
    if (start >= end) continue;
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

  if (!building) {
    const numMatch = /(\d+)/.exec(room);
    if (numMatch) {
      const roomNum = Number(numMatch[1]);
      if (roomNum >= 50 && roomNum < 200) building = 'Корпус 1';
      else if (roomNum >= 1 && roomNum < 50) building = 'Корпус 2';
    } else if (/мастерск|столовая/i.test(room)) {
      building = 'Корпус 2';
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
  return s.replace(/\s+/g, '').toUpperCase().slice(0, 40);
}

export function parseScheduleHtml(html: string) {
  const doc = parse(html) as HtmlNode;
  const body = descendants(doc, 'body', 1)[0] ?? doc;
  const bodyText = stripTags(body, 200_000);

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
      dateText = dateMatch[0].replace(/^на\s+/i, '').trim().slice(0, 60);
    }
    if (!weekdayText && dateMatch[4]) {
      weekdayText = dateMatch[4].toLowerCase().slice(0, 20);
    }
  }

  const tableHtml = descendants(body, 'table', 100).find(table => stripTags(table, 8192).includes('1 пара'));
  if (!tableHtml) {
    return { dateIso, dateText, weekdayText, bells: DEFAULT_BELLS, groups: {} };
  }

  const rows = descendants(tableHtml, 'tr', 250, 'table');
  const bells: BellPeriod[] = [];
  let columnMetas: ColumnMeta[] = [];
  const groups: Record<string, LessonSlot[]> = Object.create(null);
  const dashRe = /^[-–—.\s]*$/;

  for (const rowHtml of rows) {
    const cellMatches = (rowHtml.childNodes ?? []).filter(node => node.tagName === 'th' || node.tagName === 'td').slice(0, 30);
    if (cellMatches.length < 2) continue;

    const firstCellText = stripTags(cellMatches[0]);
    if (!firstCellText || firstCellText.toLowerCase() === 'группа') {
      const nextMetas: ColumnMeta[] = [];
      let nextAutoPair = 1;
      for (let i = 1; i < cellMatches.length; i++) {
        const txt = stripTags(cellMatches[i]);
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
          nextMetas.push({ colIndex: i, pairNumber: num, label: txt.slice(0, 40), isSpacer: false });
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
        const cell = cellMatches[meta.colIndex];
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
    if (!/^[\p{L}\p{N}._-]+$/u.test(groupName) || groupName === '__PROTO__' || groupName === 'CONSTRUCTOR' || groupName === 'PROTOTYPE') {
      continue;
    }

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
      const cellHtml = cellMatches[meta.colIndex];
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
        if (roomParsed.room && !room) room = roomParsed.room.slice(0, 60);
        if (roomParsed.building && !building) building = roomParsed.building.slice(0, 40);
        if (roomParsed.rawRoom && !rawRoom) rawRoom = roomParsed.rawRoom.slice(0, 80);

        if (roomParsed.cleanedText) {
          const { teachers: foundTeachers, cleaned } = extractTeachers(roomParsed.cleanedText);
          for (const t of foundTeachers) {
            if (!teachers.includes(t)) teachers.push(t.slice(0, 80));
          }
          if (cleaned && cleaned !== '.') {
            textFragments.push(cleaned.slice(0, 200));
          }
        }
      }

      const title = (textFragments[0] ?? (teachers.length > 0 ? 'Занятие' : rawJoined)).slice(0, 200);
      const details = textFragments.slice(1, 6);
      const combinedRawRoom = (rawRoom || [room, building].filter(Boolean).join(' · ')).slice(0, 100);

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

async function fetchSafeUpstreamHtml(): Promise<string> {
  let currentUrl = UPSTREAM_URL;
  const signal = AbortSignal.timeout(12000);
  for (let hop = 0; hop <= 2; hop++) {
    const parsedUrl = new URL(currentUrl);
    if (parsedUrl.protocol !== 'https:' || parsedUrl.port || parsedUrl.username || parsedUrl.password || !ALLOWED_UPSTREAM_HOSTS.has(parsedUrl.hostname)) {
      throw new Error('Blocked upstream redirect target');
    }

    const response = await fetch(currentUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) KumGKSchedule/2.1',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'manual',
      signal,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('Invalid redirect');
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Upstream status ${response.status}`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      throw new Error('Unexpected upstream content-type');
    }

    const declaredLength = Number(response.headers.get('content-length') || '0');
    if (declaredLength > MAX_UPSTREAM_BYTES) {
      throw new Error('Upstream response too large');
    }

    const reader = response.body?.getReader();
    if (!reader) {
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_UPSTREAM_BYTES) {
        throw new Error('Upstream response too large');
      }
      return text;
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_UPSTREAM_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error('Upstream response exceeded size cap');
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  }
  throw new Error('Too many redirects');
}


export async function getSchedule(allowStale = false): Promise<Record<string, unknown>> {
  if (cachedSchedule && cachedSchedule.expiresAt > Date.now()) return cachedSchedule.payload;
  if (!pendingSchedule) {
    pendingSchedule = (async () => {
      const parsed = parseScheduleHtml(await fetchSafeUpstreamHtml());
      const now = Date.now();
      const payload = { ...parsed, fetchedAtMs: now };
      if (!parsed.dateIso) throw new Error('Schedule unavailable');
      cachedSchedule = { payload, expiresAt: now + CACHE_TTL_MS };
      return payload;
    })().finally(() => { pendingSchedule = null; });
  }
  try { return await pendingSchedule; }
  catch (error) {
    if (allowStale && cachedSchedule && Date.now() - cachedSchedule.expiresAt < 60 * 60 * 1000) return cachedSchedule.payload;
    throw error;
  }
}
