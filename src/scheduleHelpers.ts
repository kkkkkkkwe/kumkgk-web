import {roomKey, buildingKey, explicitBuilding} from './lib/roomIdentity.js';
import type { SessionCalendar } from '../server/sessionCalendar';
export interface BellPeriod {
  pairNumber: number;
  timeSpan: string;
  halves: string[];
  label: string;
}

export type UserRole = 'STUDENT' | 'TEACHER';

export interface LessonSlot {
  sourceIncomplete?: boolean;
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
  groups?: string[];
}

export interface ScheduleData {
  sourceIncomplete?: boolean;
  dateIso: string | null;
  dateText: string;
  weekdayText: string;
  bells: BellPeriod[];
  groups: Record<string, LessonSlot[]>;
  fetchedAtMs?: number;
  days?: Array<Pick<ScheduleData, 'dateIso'|'dateText'|'weekdayText'|'bells'|'groups'|'sourceIncomplete'>>;
  session?: { calendar: SessionCalendar | null; status:'current'|'stale'|'unavailable'; fetchedAtMs:number|null };
  stale?: boolean;
  ordinaryUnavailable?: boolean;
}

export function collegeIso(at:Date) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Yekaterinburg'}).format(at);
}
export function displayDate(iso:string) {
  return new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'long'}).format(new Date(iso+'T12:00:00Z'));
}
export function publishedGroups(payload:ScheduleData|null):string[] {
  if(!payload) return [];
  return [...new Set([ ...Object.keys(payload.groups), ...(payload.days??[]).flatMap(d=>Object.keys(d.groups)),
    ...(payload.session?.calendar?.groups??[]) ])].sort((a,b)=>a.localeCompare(b,'ru'));
}
export function selectDay(payload:ScheduleData|null, iso:string):ScheduleData|null {
  if(!payload) return null;
  const day=payload.days?.find(d=>d.dateIso===iso)??(payload.dateIso===iso?payload:null);
  return day ? {...payload,...day,sourceIncomplete:!!day.sourceIncomplete} : {...payload,dateIso:iso,dateText:displayDate(iso),
    weekdayText:new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',weekday:'long'}).format(new Date(iso+'T12:00:00Z')),bells:[],groups:{}};
}
export function roomSessionAt(schedule:ScheduleData|null, room:string, building:string, span:string) {
  const limits=parseSpanMinutes(span);
  if(!schedule || !limits) return [];
  const b=buildingKey(explicitBuilding(room,building));
  return (schedule.session?.calendar?.events??[]).filter(e=>{
    if(e.dateIso!==schedule.dateIso || !e.room || roomKey(e.room)!==roomKey(room) || (b && buildingKey(explicitBuilding(e.room,e.building)) && buildingKey(explicitBuilding(e.room,e.building))!==b)) return false;
    const start=e.start ? parseTimeToMinutes(e.start) : null, end=e.end ? parseTimeToMinutes(e.end) : null;
    return (start===null || start < limits[1]) && (end===null || limits[0] < end);
  });
}
export function canSuggestRooms(schedule:ScheduleData|null) {
  return !!schedule && !schedule.stale && schedule.session?.status==='current' && !!schedule.session.calendar && !schedule.session.calendar.events.some(e=>e.dateIso===schedule.dateIso && !e.room);
}

export interface DirectorySlot {
  pairNumber: number;
  timeSpan: string;
  group: string;
  title: string;
  room: string;
  building: string;
  teachers: string[];
  label: string;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  isTeacher: boolean;
  building: string;
  slots: DirectorySlot[];
}

export type LiveKind =
  | 'ACTIVE'
  | 'BREAK'
  | 'UPCOMING'
  | 'FINISHED'
  | 'FUTURE_DAY'
  | 'PAST_DAY'
  | 'UNKNOWN';

export interface LiveStatus {
  kind: LiveKind;
  label: string;
  sublabel: string;
  activePairNumber: number | null;
  nextPairNumber: number | null;
  progressPercent: number;
  isHalfBreak: boolean;
  breakTotalMinutes: number;
}

export function parseSpanMinutes(span: string): [number, number] | null {
  const parts = span.split(/[–-]/);
  if (parts.length !== 2) return null;
  const s = parseTimeToMinutes(parts[0]);
  const e = parseTimeToMinutes(parts[1]);
  if (s === null || e === null) return null;
  return [s, e];
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const parts = hhmm.trim().split(':');
  if (parts.length !== 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function formatMinutesToTime(mins: number): string {
  const h = Math.max(0, Math.min(23, Math.floor(mins / 60)));
  const m = Math.max(0, Math.min(59, mins % 60));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatPairCode(pairNumber: number, label = ''): string {
  if (pairNumber === 0 || label.toLowerCase().includes('класс')) return 'КЧ';
  return String(pairNumber).padStart(2, '0');
}

export function formatPairTitle(pairNumber: number, label = ''): string {
  if (label) return label;
  return pairNumber === 0 ? 'Классный час' : `${pairNumber} пара`;
}

function formatPairGenitive(pairNumber: number, label = ''): string {
  if (pairNumber === 0 || label.toLowerCase().includes('класс')) return 'классного часа';
  return `${pairNumber} пары`;
}

export function getInnerBreak(halves: string[]): [number, number, number] | null {
  if (halves.length < 2) return null;
  const first = parseSpanMinutes(halves[0]);
  const second = parseSpanMinutes(halves[1]);
  if (!first || !second) return null;
  const diff = second[0] - first[1];
  return diff > 0 ? [first[1], second[0], diff] : null;
}

export function computeBreakBetween(prevSpan: string, nextSpan: string): [number, number, number] | null {
  const prev = parseSpanMinutes(prevSpan);
  const next = parseSpanMinutes(nextSpan);
  if (!prev || !next) return null;
  const diff = next[0] - prev[1];
  return diff > 0 ? [prev[1], next[0], diff] : null;
}

export function formatMinutesRemaining(mins: number): string {
  if (mins <= 1) return 'менее 1 мин';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h} ч ${m} мин`;
  if (h > 0) return `${h} ч`;
  return `${m} мин`;
}

export type OrdinaryCoverage='unpublished'|'incomplete'|'complete';
export function isCompleteOrdinaryRow(slots:LessonSlot[]|undefined,bells:BellPeriod[]):boolean {
  if(!Array.isArray(slots)||!slots.length||!Array.isArray(bells)||!bells.length)return false;
  const pairs=new Set(slots.map(s=>s.pairNumber));
  return pairs.size===slots.length && bells.every(b=>pairs.has(b.pairNumber)) &&
    slots.every(s=>Number.isSafeInteger(s.pairNumber)&&s.pairNumber>=0&&!s.sourceIncomplete&&typeof s.isEmpty==='boolean'&&(s.isEmpty||Boolean(s.title?.trim())));
}
export function ordinaryTableCoverage(day:ScheduleData|null):OrdinaryCoverage {
  if(!day)return 'unpublished';
  if(day.ordinaryUnavailable || day.sourceIncomplete)return 'incomplete';
  const rows=Object.values(day.groups);
  if(!rows.length||!day.bells.length)return 'unpublished';
  return rows.every(row=>isCompleteOrdinaryRow(row,day.bells))?'complete':'incomplete';
}
export function ordinaryRowCoverage(day:ScheduleData|null,slots:LessonSlot[]|undefined,coverage=ordinaryTableCoverage(day)):OrdinaryCoverage {
  if(!day||coverage==='unpublished')return 'unpublished';
  if(coverage==='incomplete')return 'incomplete';
  return slots ? isCompleteOrdinaryRow(slots,day.bells)?'complete':'incomplete' : 'unpublished';
}
/** Presentation-only placeholders: missing cells are unknown, never a free period.
 * Only fill gaps within an actually supplied row; never invent another group's row. */
export function withUnpublishedSlots(day:ScheduleData|null,slots:LessonSlot[]|undefined):LessonSlot[] {
  if(!day||!slots)return [];
  const existing=new Set(slots.map(s=>s.pairNumber));
  const missing=day.bells.filter(b=>!existing.has(b.pairNumber)).map(b=>({...b,title:'',teachers:[],details:[],room:'',building:'',rawRoom:'',isEmpty:true,isCustomTime:false,sourceIncomplete:true}));
  return missing.length ? [...slots,...missing].sort((a,b)=>a.pairNumber-b.pairNumber) : slots;
}

export function getVisibleSlots(slots: LessonSlot[]): LessonSlot[] {
  let lastNonEmpty = -1;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (!slots[i].isEmpty || slots[i].sourceIncomplete) {
      lastNonEmpty = i;
      break;
    }
  }
  if (lastNonEmpty < 0) return [];
  return slots.slice(0, lastNonEmpty + 1);
}

export function getCourseNumber(groupName: string, dateIso: string | null): number | null {
  const m = /-(\d{2})$/.exec(groupName);
  if (!m) return null;
  const admitYear = 2000 + Number(m[1]);
  const ref = dateIso ? new Date(`${dateIso}T12:00:00`) : new Date();
  const month = ref.getMonth() + 1;
  const year = ref.getFullYear();
  const academicStartYear = month >= 9 ? year : year - 1;
  const course = academicStartYear - admitYear + 1;
  return course >= 1 && course <= 5 ? course : null;
}

export function computeLiveStatus(
  schedule: ScheduleData | null,
  groupSlots: LessonSlot[] | undefined,
  todayIso: string,
  nowMins: number,
  ignoreDateMismatch = false,
): LiveStatus {
  if (!schedule) {
    return {
      kind: 'UNKNOWN',
      label: 'Нет данных',
      sublabel: 'Загрузите расписание',
      activePairNumber: null,
      nextPairNumber: null,
      progressPercent: 0,
      isHalfBreak: false,
      breakTotalMinutes: 0,
    };
  }

  const coverage=ordinaryRowCoverage(schedule,groupSlots);
  if(coverage!=='complete'||schedule.stale) {
    return {kind:'UNKNOWN',label:coverage==='incomplete'?'Расписание опубликовано не полностью':schedule.stale?'Сохранённое расписание':'Расписание не опубликовано',
      sublabel:coverage==='incomplete'?'Показаны только опубликованные сведения; текущие статусы не подтверждены':'Текущие статусы не подтверждены',
      activePairNumber:null,nextPairNumber:null,progressPercent:0,isHalfBreak:false,breakTotalMinutes:0};
  }

  if (!ignoreDateMismatch && schedule.dateIso) {
    if (schedule.dateIso > todayIso) {
      const count = groupSlots?.filter((s) => !s.isEmpty).length ?? 0;
      return {
        kind: 'FUTURE_DAY',
        label: `Предстоящее · ${schedule.dateText}`,
        sublabel: count > 0 ? `Запланировано пар: ${count}` : 'Расписание опубликовано',
        activePairNumber: null,
        nextPairNumber: null,
        progressPercent: 0,
        isHalfBreak: false,
        breakTotalMinutes: 0,
      };
    }
    if (schedule.dateIso < todayIso) {
      return {
        kind: 'PAST_DAY',
        label: `Архив · ${schedule.dateText}`,
        sublabel: 'На сайте предыдущий учебный день',
        activePairNumber: null,
        nextPairNumber: null,
        progressPercent: 100,
        isHalfBreak: false,
        breakTotalMinutes: 0,
      };
    }
  }

  const activeSlots = (groupSlots ?? []).filter((s) => !s.isEmpty && !s.sourceIncomplete);
  if(!activeSlots.length) return {
    kind:'FINISHED',label:'Занятий нет',sublabel:'В опубликованной таблице пар нет',activePairNumber:null,nextPairNumber:null,
    progressPercent:0,isHalfBreak:false,breakTotalMinutes:0,
  };
  const periods = (
    activeSlots.length > 0
      ? activeSlots.map((slot) => {
          const span = parseSpanMinutes(slot.timeSpan);
          if (!span) return null;
          return {
            pairNumber: slot.pairNumber,
            label: slot.label,
            timeSpan: slot.timeSpan,
            halves: slot.halves,
            title: slot.title,
            start: span[0],
            end: span[1],
          };
        })
      : schedule.bells.map((bell) => {
          const span = parseSpanMinutes(bell.timeSpan);
          if (!span) return null;
          return {
            pairNumber: bell.pairNumber,
            label: bell.label,
            timeSpan: bell.timeSpan,
            halves: bell.halves,
            title: '',
            start: span[0],
            end: span[1],
          };
        })
  )
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .sort((a, b) => a.start - b.start);

  if (periods.length === 0) {
    return {
      kind: 'FINISHED',
      label: 'Занятий нет',
      sublabel: 'Свободный день по расписанию',
      activePairNumber: null,
      nextPairNumber: null,
      progressPercent: 0,
      isHalfBreak: false,
      breakTotalMinutes: 0,
    };
  }

  for (let i = 0; i < periods.length; i++) {
    const cur = periods[i];
    const curTitle = formatPairTitle(cur.pairNumber, cur.label);
    const curGenitive = formatPairGenitive(cur.pairNumber, cur.label);

    if (nowMins >= cur.start && nowMins < cur.end) {
      const halfSpans = cur.halves.map(parseSpanMinutes).filter((h): h is [number, number] => h !== null);
      if (halfSpans.length >= 2) {
        for (let hIdx = 0; hIdx < halfSpans.length; hIdx++) {
          const h = halfSpans[hIdx];
          if (nowMins >= h[0] && nowMins < h[1]) {
            const total = Math.max(1, h[1] - h[0]);
            const pct = Math.max(0, Math.min(100, Math.round(((nowMins - h[0]) * 100) / total)));
            const rem = h[1] - nowMins;
            const titlePart = cur.title ? `${cur.title} · ` : '';
            const nextH = halfSpans[hIdx + 1];
            const remPrefix =
              hIdx === 0 && nextH && nextH[0] > h[1]
                ? '1 пол. · до перемены'
                : `${hIdx + 1} пол. · до конца`;
            return {
              kind: 'ACTIVE',
              label: `Идёт ${curTitle}`,
              sublabel: `${titlePart}${remPrefix} ${formatMinutesRemaining(rem)}`,
              activePairNumber: cur.pairNumber,
              nextPairNumber: periods[i + 1]?.pairNumber ?? null,
              progressPercent: pct,
              isHalfBreak: false,
              breakTotalMinutes: 0,
            };
          }
          const nextHalf = halfSpans[hIdx + 1];
          if (nextHalf && nowMins >= h[1] && nowMins < nextHalf[0]) {
            const totalBreak = Math.max(1, nextHalf[0] - h[1]);
            const pct = Math.max(0, Math.min(100, Math.round(((nowMins - h[1]) * 100) / totalBreak)));
            const wait = nextHalf[0] - nowMins;
            return {
              kind: 'BREAK',
              label: `Сейчас перемена · ${totalBreak} мин`,
              sublabel: `Внутри ${curGenitive} · до ${hIdx + 2} пол.: ${formatMinutesRemaining(wait)}`,
              activePairNumber: cur.pairNumber,
              nextPairNumber: cur.pairNumber,
              progressPercent: pct,
              isHalfBreak: true,
              breakTotalMinutes: totalBreak,
            };
          }
        }
      }

      const total = Math.max(1, cur.end - cur.start);
      const pct = Math.max(0, Math.min(100, Math.round(((nowMins - cur.start) * 100) / total)));
      const rem = cur.end - nowMins;
      const titlePart = cur.title ? `${cur.title} · ` : '';
      return {
        kind: 'ACTIVE',
        label: `Идёт ${curTitle}`,
        sublabel: `${titlePart}до конца ${formatMinutesRemaining(rem)}`,
        activePairNumber: cur.pairNumber,
        nextPairNumber: periods[i + 1]?.pairNumber ?? null,
        progressPercent: pct,
        isHalfBreak: false,
        breakTotalMinutes: 0,
      };
    }

    if (nowMins < cur.start) {
      const prev = periods[i - 1];
      if (prev && nowMins >= prev.end) {
        const totalBreak = Math.max(1, cur.start - prev.end);
        const pct = Math.max(0, Math.min(100, Math.round(((nowMins - prev.end) * 100) / totalBreak)));
        const wait = cur.start - nowMins;
        return {
          kind: 'BREAK',
          label: totalBreak >= 25 ? `Большая перемена · ${totalBreak} мин` : `Сейчас перемена · ${totalBreak} мин`,
          sublabel: `До ${curGenitive}: ${formatMinutesRemaining(wait)}`,
          activePairNumber: null,
          nextPairNumber: cur.pairNumber,
          progressPercent: pct,
          isHalfBreak: false,
          breakTotalMinutes: totalBreak,
        };
      }

      const wait = cur.start - nowMins;
      const startStr = cur.timeSpan.split('–')[0] ?? '';
      return {
        kind: 'UPCOMING',
        label: `Начало в ${startStr}`,
        sublabel: `До ${curGenitive}: ${formatMinutesRemaining(wait)}`,
        activePairNumber: null,
        nextPairNumber: cur.pairNumber,
        progressPercent: 0,
        isHalfBreak: false,
        breakTotalMinutes: 0,
      };
    }
  }

  const lastEnd = periods[periods.length - 1].timeSpan.split('–')[1] ?? '';
  return {
    kind: 'FINISHED',
    label: 'Занятия завершены',
    sublabel: `Последнее занятие закончилось в ${lastEnd}`,
    activePairNumber: null,
    nextPairNumber: null,
    progressPercent: 100,
    isHalfBreak: false,
    breakTotalMinutes: 0,
  };
}

export function buildDirectoryIndex(schedule: ScheduleData | null): {
  teachers: DirectoryEntry[];
  rooms: DirectoryEntry[];
} {
  if (!schedule) return { teachers: [], rooms: [] };
  const teacherMap = new Map<string, { name: string; building: string; slots: DirectorySlot[] }>();
  const roomMap = new Map<string, { name: string; building: string; slots: DirectorySlot[] }>();

  for (const [group, slots] of Object.entries(schedule.groups)) {
    for (const slot of slots) {
      if (slot.isEmpty || slot.sourceIncomplete) continue;
      const inferredBld = inferBuilding(slot.room || slot.rawRoom, slot.building);
      const dirSlot: DirectorySlot = {
        pairNumber: slot.pairNumber,
        timeSpan: slot.timeSpan,
        group,
        title: slot.title,
        room: slot.room,
        building: inferredBld,
        teachers: slot.teachers,
        label: slot.label,
      };
      for (const t of slot.teachers) {
        const key = t.toLowerCase();
        const existing = teacherMap.get(key) ?? { name: t, building: inferredBld, slots: [] };
        if (!existing.building && inferredBld) existing.building = inferredBld;
        existing.slots.push(dirSlot);
        teacherMap.set(key, existing);
      }
      if (slot.rawRoom || slot.room) {
        const name = slot.sourceBuilding!==undefined ? [slot.room,slot.sourceBuilding].filter(Boolean).join(' · ') : slot.rawRoom||slot.room;
        const building = slot.sourceBuilding??explicitBuilding(name,slot.building);
        const key = roomKey(slot.room||name)+'|'+buildingKey(building);
        const existing = roomMap.get(key) ?? { name, building, slots: [] };
        existing.slots.push(dirSlot);
        roomMap.set(key, existing);
      }
    }
  }

  for(const event of schedule.session?.calendar?.events??[]) {
    if(event.dateIso!==schedule.dateIso || !event.room) continue;
    const name=[event.room,event.building].filter(Boolean).join(' · ');
    const building=explicitBuilding(event.room,event.building);
    const key=roomKey(event.room)+'|'+buildingKey(building);
    if(!roomMap.has(key)) roomMap.set(key,{name,building,slots:[]});
  }
  const teachers: DirectoryEntry[] = [...teacherMap.entries()]
    .map(([k, v]) => ({
      id: `t:${k}`,
      name: v.name,
      isTeacher: true,
      building: v.building,
      slots: [...v.slots].sort((a, b) => a.pairNumber - b.pairNumber),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  const rooms: DirectoryEntry[] = [...roomMap.entries()]
    .map(([k, v]) => ({
      id: `r:${k}`,
      name: v.name,
      isTeacher: false,
      building: v.building,
      slots: [...v.slots].sort((a, b) => a.pairNumber - b.pairNumber),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  return { teachers, rooms };
}

export function buildTeacherSlots(schedule: ScheduleData | null, teacherName: string): LessonSlot[] {
  if (!schedule || !teacherName.trim()) return [];
  const key = teacherName.trim().toLowerCase();
  const bells = schedule.bells;
  const incomplete=ordinaryTableCoverage(schedule)!=='complete';

  const byPair = new Map<number, Array<{ group: string; slot: LessonSlot }>>();
  for (const [group, slots] of Object.entries(schedule.groups)) {
    for (const slot of slots) {
      if (slot.isEmpty || slot.sourceIncomplete) continue;
      if (slot.teachers.some((t) => t.toLowerCase() === key)) {
        const arr = byPair.get(slot.pairNumber) ?? [];
        arr.push({ group, slot });
        byPair.set(slot.pairNumber, arr);
      }
    }
  }

  const allPairNumbers = [...new Set([...bells.map((b) => b.pairNumber), ...byPair.keys()])].sort((a, b) => a - b);

  return allPairNumbers.map((pairNum) => {
    const bell = bells.find((b) => b.pairNumber === pairNum);
    const matches = byPair.get(pairNum) ?? [];
    if (matches.length === 0) {
      return {
        ...(incomplete?{sourceIncomplete:true}:{}),
        pairNumber: pairNum,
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
        label: bell?.label ?? '',
        groups: [],
      };
    }

    const first = matches[0].slot;
    const mergedGroups = [...new Set(matches.map((m) => m.group))];
    const mergedRooms = [...new Set(matches.map((m) => m.slot.room).filter(Boolean))];
    const mergedBuildings = [...new Set(matches.map((m) => m.slot.building).filter(Boolean))];
    const mergedRawRooms = [...new Set(matches.map((m) => m.slot.rawRoom).filter(Boolean))];
    const mergedDetails = [...new Set(matches.flatMap((m) => m.slot.details))];
    const mergedTitles = [...new Set(matches.map((m) => m.slot.title))];

    return {
      pairNumber: pairNum,
      timeSpan: first.timeSpan || bell?.timeSpan || '',
      halves: first.halves.length > 0 ? first.halves : (bell?.halves ?? []),
      title: mergedTitles.join(' / '),
      teachers: [teacherName],
      details: mergedDetails,
      room: mergedRooms.join(', '),
      building: mergedBuildings.join(', '),
      rawRoom: mergedRawRooms.join(', '),
      isEmpty: false,
      isCustomTime: first.isCustomTime,
      label: first.label || bell?.label || '',
      groups: mergedGroups,
    };
  });
}

export function inferBuilding(room: string, explicitBuilding = ''): string {
  const b = explicitBuilding.trim();
  if (b) return b;
  const r = room.trim();
  if (!r) return '';
  const numMatch = /(\d+)/.exec(r);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 50 && n < 200) return 'Корпус 1';
    if (n >= 1 && n < 50) return 'Корпус 2';
  }
  if (/мастерск|столовая/i.test(r)) return 'Корпус 2';
  return '';
}

export interface RoomNavHint {
  building: string;
  zoneLabel: string;
  transitionNote: string | null;
}

export function getRoomNavHint(
  slot: LessonSlot,
  prevSlot: LessonSlot | null = null,
  breakMinutes: number | null = null,
): RoomNavHint | null {
  const building = inferBuilding(slot.room || slot.rawRoom, slot.building);
  const roomText = (slot.room || slot.rawRoom).toLowerCase();
  if (!building && !roomText) return null;

  let zoneLabel = '';
  if (roomText.includes('мастерск')) {
    zoneLabel = 'учебные мастерские';
  } else if (roomText.includes('столов')) {
    zoneLabel = 'столовая · 2 корпус';
  } else if (roomText.includes('спорт')) {
    zoneLabel = 'спортивный зал';
  } else if (roomText.includes('акт')) {
    zoneLabel = 'актовый зал';
  } else if (roomText.includes('дистант')) {
    zoneLabel = 'онлайн-формат';
  } else if (building.includes('1')) {
    zoneLabel = 'главный корпус (ауд. 50+)';
  } else if (building.includes('2')) {
    zoneLabel = 'второй корпус (ауд. 1–49)';
  }

  let transitionNote: string | null = null;
  if (prevSlot && !prevSlot.isEmpty && !slot.isEmpty) {
    const prevBuilding = inferBuilding(prevSlot.room || prevSlot.rawRoom, prevSlot.building);
    if (prevBuilding && building && prevBuilding !== building) {
      if (breakMinutes !== null && breakMinutes <= 10) {
        transitionNote = `Переход из ${prevBuilding} · перемена ${breakMinutes} мин, выходите сразу`;
      } else if (breakMinutes !== null && breakMinutes >= 25) {
        transitionNote = `Переход из ${prevBuilding} · большая перемена ${breakMinutes} мин`;
      } else {
        transitionNote = `Переход из ${prevBuilding}`;
      }
    }
  }

  return { building, zoneLabel, transitionNote };
}

export function computeCampusTransition(
  prev: LessonSlot | null,
  next: LessonSlot | null,
  breakMinutes: number | null = null,
): string | null {
  if (!prev || !next || prev.isEmpty || next.isEmpty) return null;
  const b1 = inferBuilding(prev.room || prev.rawRoom, prev.building);
  const b2 = inferBuilding(next.room || next.rawRoom, next.building);
  if (!b1 || !b2 || b1 === b2) return null;
  if (breakMinutes !== null && breakMinutes <= 10) {
    return `Переход: ${b1} → ${b2} · короткая перемена ${breakMinutes} мин`;
  }
  if (breakMinutes !== null && breakMinutes >= 25) {
    return `Переход: ${b1} → ${b2} · успеете и перейти, и пообедать`;
  }
  return `Переход: ${b1} → ${b2}`;
}

export function findFreeRooms(
  schedule: ScheduleData | null,
  pairNumber: number,
): Array<{ room: string; building: string }> {
  if (!schedule || !canSuggestRooms(schedule)) return [];
  const span=schedule.bells.find(b=>b.pairNumber===pairNumber)?.timeSpan;
  if(!span) return [];
  const allRooms = new Map<string, { room: string; building: string }>();
  const busyKeys = new Set<string>();

  for (const slots of Object.values(schedule.groups)) {
    for (const slot of slots) {
      if (slot.isEmpty || !slot.rawRoom) continue;
      const key = slot.rawRoom.toLowerCase();
      const bld = inferBuilding(slot.room || slot.rawRoom, slot.building);
      if (!allRooms.has(key)) {
        allRooms.set(key, { room: slot.rawRoom, building: bld });
      }
      if (slot.pairNumber === pairNumber) {
        busyKeys.add(key);
      }
    }
  }

  return [...allRooms.entries()]
    .filter(([key,r]) => !busyKeys.has(key) && !roomSessionAt(schedule,r.room,r.building,span).length)
    .map(([, val]) => val)
    .sort((a, b) => a.room.localeCompare(b.room, 'ru'));
}

export interface CompactSlotSnapshot {
  pairNumber: number;
  label: string;
  timeSpan: string;
  title: string;
  teachers: string[];
  groups: string[];
  room: string;
  building: string;
  rawRoom: string;
  isEmpty: boolean;
}

export type SlotDiffKind = 'ADDED' | 'REMOVED' | 'CHANGED';

export interface SlotDiff {
  pairNumber: number;
  pairTitle: string;
  kind: SlotDiffKind;
  badges: string[];
  summary: string;
}

export interface ScheduleDiffResult {
  totalChanges: number;
  byPair: Record<number, SlotDiff>;
  removed: SlotDiff[];
  items: SlotDiff[];
}

export function toCompactSnapshots(slots: LessonSlot[] | undefined): CompactSlotSnapshot[] {
  if (!slots) return [];
  return slots.map((s) => ({
    pairNumber: s.pairNumber,
    label: s.label,
    timeSpan: s.timeSpan,
    title: s.title,
    teachers: [...s.teachers],
    groups: [...(s.groups ?? [])],
    room: s.room,
    building: inferBuilding(s.room || s.rawRoom, s.building),
    rawRoom: s.rawRoom,
    isEmpty: s.isEmpty,
  }));
}

export function slotsFingerprint(slots: CompactSlotSnapshot[]): string {
  return slots
    .map((s) =>
      [
        s.pairNumber,
        s.isEmpty ? '1' : '0',
        s.timeSpan,
        s.title,
        s.rawRoom || s.room,
        s.building,
        s.teachers.join(','),
        s.groups.join(','),
      ].join('|'),
    )
    .join(';;');
}

export function computeScheduleDiff(
  prevSlots: CompactSlotSnapshot[] | null | undefined,
  currSlots: CompactSlotSnapshot[] | null | undefined,
  isTeacherMode: boolean,
): ScheduleDiffResult {
  if (!prevSlots || !currSlots) {
    return { totalChanges: 0, byPair: {}, removed: [], items: [] };
  }

  const prevMap = new Map<number, CompactSlotSnapshot>();
  for (const s of prevSlots) prevMap.set(s.pairNumber, s);
  const currMap = new Map<number, CompactSlotSnapshot>();
  for (const s of currSlots) currMap.set(s.pairNumber, s);

  const allPairs = [...new Set([...prevMap.keys(), ...currMap.keys()])].sort((a, b) => a - b);
  const byPair: Record<number, SlotDiff> = {};
  const removed: SlotDiff[] = [];
  const items: SlotDiff[] = [];

  for (const pairNum of allPairs) {
    const prev = prevMap.get(pairNum);
    const curr = currMap.get(pairNum);
    const pairTitle = formatPairTitle(pairNum, curr?.label || prev?.label || '');

    const prevActive = prev && !prev.isEmpty;
    const currActive = curr && !curr.isEmpty;

    if (!prevActive && currActive && curr) {
      const diff: SlotDiff = {
        pairNumber: pairNum,
        pairTitle,
        kind: 'ADDED',
        badges: ['Добавлена пара'],
        summary: `Назначено: ${curr.title}${curr.rawRoom ? ` (${curr.rawRoom})` : ''}`,
      };
      byPair[pairNum] = diff;
      items.push(diff);
      continue;
    }

    if (prevActive && !currActive && prev) {
      const diff: SlotDiff = {
        pairNumber: pairNum,
        pairTitle,
        kind: 'REMOVED',
        badges: ['Пара снята'],
        summary: `Было: ${prev.title}${prev.rawRoom ? ` (${prev.rawRoom})` : ''}`,
      };
      byPair[pairNum] = diff;
      removed.push(diff);
      items.push(diff);
      continue;
    }

    if (prevActive && currActive && prev && curr) {
      const badges: string[] = [];
      const parts: string[] = [];

      if (prev.title !== curr.title) {
        badges.push('Замена предмета');
        parts.push(`Предмет: ${prev.title} → ${curr.title}`);
      }
      const prevRoom = prev.rawRoom || prev.room;
      const currRoom = curr.rawRoom || curr.room;
      if (prevRoom !== currRoom) {
        badges.push('Смена кабинета');
        parts.push(`Кабинет: ${prevRoom || '—'} → ${currRoom || '—'}`);
      }
      if (prev.timeSpan !== curr.timeSpan) {
        badges.push('Новое время');
        parts.push(`Время: ${prev.timeSpan || '—'} → ${curr.timeSpan || '—'}`);
      }
      if (isTeacherMode) {
        const g1 = prev.groups.join(', ');
        const g2 = curr.groups.join(', ');
        if (g1 !== g2) {
          badges.push('Другие группы');
          parts.push(`Группы: ${g1 || '—'} → ${g2 || '—'}`);
        }
      } else {
        const t1 = prev.teachers.join(', ');
        const t2 = curr.teachers.join(', ');
        if (t1 !== t2) {
          badges.push('Замена преподавателя');
          parts.push(`Преподаватель: ${t1 || '—'} → ${t2 || '—'}`);
        }
      }

      if (badges.length > 0) {
        const diff: SlotDiff = {
          pairNumber: pairNum,
          pairTitle,
          kind: 'CHANGED',
          badges,
          summary: parts.join(' · '),
        };
        byPair[pairNum] = diff;
        items.push(diff);
      }
    }
  }

  return {
    totalChanges: items.length,
    byPair,
    removed,
    items,
  };
}

