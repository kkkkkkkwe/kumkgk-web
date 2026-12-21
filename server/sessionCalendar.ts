import { parse } from 'parse5';

export const SESSION_URL = 'https://kumgk.ru/raspisanie-zanyatij/raspisanie-sessii';
export interface SessionCalendar {
  groups: string[];
  // College-local calendar dates and wall times (Asia/Yekaterinburg), not UTC instants.
  events: { group: string; dateIso: string; start: string | null; end: string | null;
    room: string; building: string; title: string }[];
  notes: Record<string, string>;
}

interface Node {
  nodeName: string; tagName?: string; value?: string; attrs?: {name: string; value: string}[];
  childNodes?: Node[]; parentNode?: Node | null;
}
const hidden = new Set(['script', 'style', 'template']);
function* descendants(root: Node, skipTables = false): Generator<Node> {
  const stack = [...(root.childNodes ?? [])].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (hidden.has(n.nodeName)) continue;
    yield n;
    if (skipTables && n.tagName === 'table') continue;
    for (let i = (n.childNodes?.length ?? 0) - 1; i >= 0; i--) stack.push(n.childNodes![i]);
  }
}
function content(n: Node): string {
  const words: string[] = [];
  if (n.nodeName === '#text') return n.value ?? '';
  for (const c of descendants(n, true)) {
    if (c.nodeName === '#text') words.push(c.value ?? '');
    if (['p', 'div', 'br', 'li'].includes(c.nodeName)) words.push(' ');
  }
  return words.join('').replace(/[\s\u200b]+/gu, ' ').trim();
}

function dateHeading(s: string): string | null {
  // Word-exported HTML splits digits into spans and sometimes inserts spaces inside a month.
  const m = /^(\d{1,2})\.(\d{1,2})\.(20\d\d|\d\d)(?!\d)/u.exec(s.replace(/\s+/gu, ''));
  if (!m) return null;
  const [day, month, year] = [+m[1], +m[2], m[3].length === 2 ? 2000 + +m[3] : +m[3]];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCDate() !== day || date.getUTCMonth() !== month - 1) return null;
  return date.toISOString().slice(0, 10);
}
function wallTime(raw?: string): string | null {
  if (!raw) return null;
  const [h, m] = raw.trim().split(/[:.]/).map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59
    ? String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') : null;
}
function footer(table: Node) {
  const siblings = table.parentNode?.childNodes ?? [];
  const text: string[] = [];
  for (const next of siblings.slice(siblings.indexOf(table) + 1)) {
    if (next.tagName === 'table' || hidden.has(next.nodeName)) break;
    const value = content(next);
    if (/утверждено|расписание\s+сессии|приказ\s+от/iu.test(value)) break;
    text.push(value);
  }
  const lines = text.join(' ');
  const start = (kind: string) => {
    const times = Array.from(lines.matchAll(new RegExp('начало\\s+' + kind + '\\s*[:–—-]?\\s*(\\d{1,2}[:.]\\d{2})(?!\\d)', 'giu')), m => wallTime(m[1]));
    return times.length && times.every(t => t === times[0]) ? times[0] : null;
  };
  return { exam: start('экзамен(?:а|ов)'), consultation: start('консультаци[ийя]+') };
}
function entry(raw: string, defaultStart: string | null) {
  // Both «Уад.» and «А уд.» occur in the published document. Never infer a building from a room number.
  const loc = /(?:(?:а\s*у|у\s*а)\s*д(?:итори[яи])?|каб(?:инет)?)\.?\s*№?\s*(\d{1,3}(?:[/-]\d+)?[а-яa-z]?)(?=\s|[,.;)]|кор|$)/iu;
  const building = /кор(?:п(?:ус(?:е|а)?)?)?\.?\s*№?\s*(\d+)/iu;
  const roomNumber = raw.match(loc)?.[1];
  const named = /(?:мастерски[ех]|мастерская|спортзал|актовый\s+зал|библиотека)/iu.exec(raw)?.[0];
  const corpus = raw.match(building)?.[1];
  // Dotted module numbers (e.g. МДК.01.08) are NOT clock times.
  const clock = /(?:^|\s)(?:(?:начало|в|с)\s+(\d{1,2}[.:]\d{2})|(\d{1,2}:\d{2}))(?![.\d])(?:\s*[-–—]\s*(\d{1,2}[.:]\d{2}))?/iu.exec(raw);
  const start = clock ? wallTime(clock[1] ?? clock[2]) : defaultStart;
  const end = wallTime(clock?.[3]);
  const withoutLocation = raw.replace(loc, ' ').replace(building, ' ');
  const title = (named ? withoutLocation.replace(named, ' ') : withoutLocation)
    .replace(/\s+/g, ' ').replace(/^[,;\s]+|[,;\s]+$/g, '') || raw;
  return { title, room: roomNumber ? 'Ауд. ' + roomNumber : named ?? '', building: corpus ? 'Корпус ' + corpus : '',
    start, end: start && end && end > start ? end : null };
}

export function parseSessionCalendar(html: string): SessionCalendar {
  const groups = new Set<string>();
  const result: SessionCalendar = { groups: [], events: [], notes: {} };
  const doc = parse(html) as Node;
  for (const table of descendants(doc)) {
    if (table.tagName !== 'table') continue;
    let dates: (string | null)[] = [], notesCol = -1;
    const times = footer(table);
    for (const row of descendants(table, true)) {
      if (row.tagName !== 'tr') continue;
      const cells = (row.childNodes ?? []).filter(c => c.tagName === 'td' || c.tagName === 'th');
      const labels = cells.map(content);
      if (/^групп[аы]$/iu.test(labels[0] ?? '')) {
        dates = labels.map(dateHeading);
        if (!dates.some(Boolean)) throw Error('Не распознаны даты в заголовке таблицы сессии');
        if (labels.some((label, i) => /^\d/u.test(label) && !dates[i])) throw Error('Некорректная дата в расписании сессии');
        notesCol = labels.findIndex(s => /^примечани/iu.test(s));
        continue;
      }
      if (!dates.length || !labels.some(Boolean)) continue;
      // Do not shift a later exam into a neighbouring date if the publisher changes the layout.
      if (cells.length !== dates.length || cells.some(c => c.attrs?.some(a => ['rowspan','colspan'].includes(a.name) && a.value !== '1'))) {
        throw Error('Изменилась структура таблицы сессии');
      }
      const group = labels[0].toUpperCase().replace(/\s+/g, '').replace(/[–—−‑]/gu,'-');
      if (!/^\d{1,2}[А-ЯЁA-Z]{1,12}-\d{2}$/u.test(group)) throw Error('Не распознана группа в таблице сессии');
      groups.add(group);
      const note = labels[notesCol];
      if (note && result.notes[group] !== note) result.notes[group] = [result.notes[group], note].filter(Boolean).join('; ');
      dates.forEach((dateIso, i) => {
        if (!dateIso || !labels[i] || /^[-–—]+$/.test(labels[i])) return;
        const start = /консультаци/iu.test(labels[i]) ? times.consultation : times.exam;
        result.events.push({ group, dateIso, ...entry(labels[i], start) });
      });
    }
  }
  if (!groups.size || !result.events.length) throw Error('Официальная таблица экзаменов не найдена');
  result.groups = [...groups];
  result.events.sort((a,b) => a.dateIso.localeCompare(b.dateIso) || (a.start ?? '').localeCompare(b.start ?? ''));
  return result;
}
