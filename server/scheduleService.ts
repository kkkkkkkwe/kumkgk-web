import { parse } from 'parse5';
import { SESSION_URL, parseSessionCalendar, type SessionCalendar } from './sessionCalendar.js';

interface BellPeriod {
  pairNumber: number;
  timeSpan: string;
  halves: string[];
  label: string;
}

interface LessonSlot {
  /** Missing HTML cell, not a published empty slot. */
  sourceIncomplete?: boolean;
  /** If the display corpus is inferred/different, the corpus actually published; blank means unknown. */
  sourceBuilding?: string;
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
const CACHE_TTL_MS = 120_000;
const SESSION_TTL_MS = 30 * 60_000;
type SessionState = { calendar: SessionCalendar | null; status: 'current' | 'stale' | 'unavailable'; fetchedAtMs: number | null };
let cachedSession: { calendar: SessionCalendar; fetchedAtMs: number } | null = null;
let retrySessionAt = 0;
let pendingSession: Promise<SessionState> | null = null;

function localIso(at: Date): string { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Yekaterinburg' }).format(at); }
function sectionDate(text: string) {
  const match = /^(?:на\s+)?(\d{1,2})\s+([а-яё]+)\s+(20\d{2})(?:\s*г\.?)?(?:[\s(),]+[а-яё]+\)?)?$/i.exec(text.trim());
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), MONTHS.indexOf(match[2].toLowerCase()), Number(match[3])];
  const d = new Date(Date.UTC(year, month, day));
  if (month < 0 || day < 1 || d.getUTCMonth() !== month) return null;
  return {dateIso:d.toISOString().slice(0,10),dateText:day+' '+MONTHS[month]+' '+year+' г.',weekdayText:WEEKDAYS[d.getUTCDay()]};
}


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

export function parseScheduleHtml(html: string, today = localIso(new Date())) {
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

  // Read only rows owned by each timetable, not navigation or nested layout tables.
  const tableSet=new Set(descendants(body,'table',100).filter(t=>descendants(t,'tr',250,'table').some(row=>(row.childNodes??[]).some(c=> /^(?:1\s*пара|пара\s*1)$/i.test(stripTags(c))))));
  if(!tableSet.size) return {dateIso,dateText,weekdayText,bells:DEFAULT_BELLS,days:[],groups:Object.create(null) as Record<string,LessonSlot[]>};
  const tables:{table:HtmlNode;heading:ReturnType<typeof sectionDate>}[]=[];
  let preceding='';
  const pending=[body];
  while(pending.length){
    const n=pending.pop()!;
    if(tableSet.has(n)){
      const matches=[...preceding.matchAll(/(?:на\s+)?(\d{1,2})\s+([а-яё]+)\s+(20\d{2})/gi)];
      const h=matches.map(m=>sectionDate(m[1]+' '+m[2]+' '+m[3])).filter(Boolean).at(-1)??null;
      tables.push({table:n,heading:h});preceding='';continue;
    }
    if(['script','style','template'].includes(n.tagName??''))continue;
    if(n.nodeName==='#text')preceding=(preceding+' '+(n.value??'')).slice(-2000);
    else for(let i=(n.childNodes??[]).length-1;i>=0;i--)pending.push(n.childNodes![i]);
  }
  const bells: BellPeriod[] = [];
  let columnMetas: ColumnMeta[] = [];
  let groups: Record<string, LessonSlot[]> = Object.create(null);
  const days: {dateIso:string;dateText:string;weekdayText:string;bells:BellPeriod[];groups:Record<string,LessonSlot[]>;sourceIncomplete?:boolean}[] = [];
  let missingGroupRow=false;
  let section: ReturnType<typeof sectionDate> = null;
  const finish = () => {
    const key = section ?? (tables.length===1 && dateIso ? {dateIso,dateText,weekdayText} : null);
    if(key && Object.keys(groups).length){
      const same=days.find(d=>d.dateIso===key.dateIso);
      if(same) { Object.assign(same.groups,groups); if(missingGroupRow) same.sourceIncomplete=true; }
      else days.push({...key,bells:[...(bells.length?bells:DEFAULT_BELLS)],groups,...(missingGroupRow?{sourceIncomplete:true}:{})});
    }
    groups = Object.create(null);
    missingGroupRow=false;
  };
  const dashRe = /^[-–—.\s]*$/;

  for(const block of tables) {
    section=block.heading; bells.length=0; columnMetas=[];
    for (const rowHtml of descendants(block.table,'tr',250,'table')) {
    const cellMatches = (rowHtml.childNodes ?? []).filter(node => node.tagName === 'th' || node.tagName === 'td').slice(0, 30);
    const markedDate = sectionDate(stripTags(cellMatches[0]));
    if (markedDate) { finish(); section = markedDate; continue; }
    if (cellMatches.length < 2) {
      // A dangling group-name row cannot certify that this day's rooms are free.
      if(cellMatches.length===1 && /^[0-9]+[\p{L}\p{N}]+[-.]\d{2}$/u.test(normGroup(stripTags(cellMatches[0])))) missingGroupRow=true;
      continue;
    }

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
          ...(!cellHtml ? {sourceIncomplete:true} : {}),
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
      // Keep old display fields; room availability must not treat a corpus inferred by number as confirmed.
      const publishedCorpora=[...new Set([...rawJoined.matchAll(/кор(?:п(?:ус(?:е|а)?)?)?\.?\s*№?\s*(\d+)/giu)].map(m=>'Корпус '+m[1]))];
      const sourceBuilding=publishedCorpora.length===1 ? publishedCorpora[0] : '';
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
        ...(sourceBuilding!==building?{sourceBuilding}:{}),
        isEmpty: false,
        isCustomTime,
        label: slotLabel,
      });
    }

    groups[groupName] = slots;
  }
  finish();
  }
  days.sort((a,b)=>a.dateIso.localeCompare(b.dateIso));
  const selected = days.find(d=>d.dateIso === today) ?? days.find(d=>d.dateIso >= today) ?? days.at(-1);
  return {
    ...(selected ?? {dateIso,dateText,weekdayText,bells:bells.length ? bells : DEFAULT_BELLS,groups:Object.create(null) as Record<string,LessonSlot[]>}),
    days,
  };
}

async function fetchSafeUpstreamHtml(url = UPSTREAM_URL, timeout = 12000): Promise<string> {
  let currentUrl = url;
  const signal = AbortSignal.timeout(timeout);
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


function readSession(): Promise<SessionState> {
  const now=Date.now();
  if (cachedSession && now-cachedSession.fetchedAtMs < SESSION_TTL_MS) return Promise.resolve({...cachedSession,status:'current'});
  const fallback = (): SessionState => cachedSession && Date.now()-cachedSession.fetchedAtMs < 86_400_000
    ? {...cachedSession,status:'stale'} : {calendar:null,status:'unavailable',fetchedAtMs:null};
  if (now < retrySessionAt) return Promise.resolve(fallback());
  if (!pendingSession) pendingSession=(async ():Promise<SessionState> => {
    try {
      const calendar=parseSessionCalendar(await fetchSafeUpstreamHtml(SESSION_URL,6500));
      if (!calendar.groups.length || !calendar.events.length) throw Error('Empty session source');
      cachedSession={calendar,fetchedAtMs:Date.now()};
      return {...cachedSession,status:'current'};
    } catch { retrySessionAt=Date.now()+60_000; return fallback(); }
  })().finally(()=>{pendingSession=null});
  return pendingSession;
}

export async function getSchedule(allowStale = false): Promise<Record<string, unknown>> {
  if (cachedSchedule && cachedSchedule.expiresAt > Date.now()) return cachedSchedule.payload;
  if (!pendingSchedule) {
    pendingSchedule = (async () => {
      const [ordinary, session] = await Promise.all([fetchSafeUpstreamHtml().then(html=>parseScheduleHtml(html)).catch(()=>null),readSession()]);
      if (!ordinary?.dateIso || !Object.keys(ordinary.groups).length) {
        if(!session.calendar) throw new Error('Both schedules unavailable');
        // Keep verified sessions usable even on a day without a regular timetable.
        const last=cachedSchedule && Date.now()-cachedSchedule.expiresAt < 3600_000 ? cachedSchedule.payload : null;
        return {...(last??{dateIso:null,dateText:'',weekdayText:'',groups:{},days:[],bells:[],fetchedAtMs:null}),session,ordinaryUnavailable:true,stale:true};
      }
      const parsed=ordinary;
      const now = Date.now();
      const payload = { ...parsed, session, fetchedAtMs: now, stale: false };
      if (!parsed.dateIso || !Object.keys(parsed.groups).length) throw new Error('Schedule unavailable');
      cachedSchedule = { payload, expiresAt: now + CACHE_TTL_MS };
      return payload;
    })().finally(() => { pendingSchedule = null; });
  }
  try {
    const data=await pendingSchedule;
    if(!allowStale && data.stale) throw new Error('Current ordinary timetable unavailable');
    return data;
  }
  catch (error) {
    if (allowStale && cachedSchedule && Date.now() - cachedSchedule.expiresAt < 60 * 60 * 1000) return { ...cachedSchedule.payload, stale: true };
    throw error;
  }
}
