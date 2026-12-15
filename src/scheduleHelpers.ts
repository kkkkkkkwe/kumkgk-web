export interface BellPeriod {
  pairNumber: number;
  timeSpan: string;
  halves: string[];
  label: string;
}

export type UserRole = 'STUDENT' | 'TEACHER';

export interface LessonSlot {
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
  dateIso: string | null;
  dateText: string;
  weekdayText: string;
  bells: BellPeriod[];
  groups: Record<string, LessonSlot[]>;
  fetchedAtMs?: number;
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

export function getVisibleSlots(slots: LessonSlot[]): LessonSlot[] {
  let lastNonEmpty = -1;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (!slots[i].isEmpty) {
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

  const activeSlots = (groupSlots ?? []).filter((s) => !s.isEmpty);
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
      if (slot.isEmpty) continue;
      const dirSlot: DirectorySlot = {
        pairNumber: slot.pairNumber,
        timeSpan: slot.timeSpan,
        group,
        title: slot.title,
        room: slot.room,
        building: slot.building,
        teachers: slot.teachers,
        label: slot.label,
      };
      for (const t of slot.teachers) {
        const key = t.toLowerCase();
        const existing = teacherMap.get(key) ?? { name: t, building: slot.building, slots: [] };
        if (!existing.building && slot.building) existing.building = slot.building;
        existing.slots.push(dirSlot);
        teacherMap.set(key, existing);
      }
      if (slot.rawRoom) {
        const key = slot.rawRoom.toLowerCase();
        const existing = roomMap.get(key) ?? { name: slot.rawRoom, building: slot.building, slots: [] };
        if (!existing.building && slot.building) existing.building = slot.building;
        existing.slots.push(dirSlot);
        roomMap.set(key, existing);
      }
    }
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

  const byPair = new Map<number, Array<{ group: string; slot: LessonSlot }>>();
  for (const [group, slots] of Object.entries(schedule.groups)) {
    for (const slot of slots) {
      if (slot.isEmpty) continue;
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

export function computeCampusTransition(prev: LessonSlot | null, next: LessonSlot | null): string | null {
  if (!prev || !next || prev.isEmpty || next.isEmpty) return null;
  const b1 = prev.building.trim();
  const b2 = next.building.trim();
  if (!b1 || !b2 || b1 === b2) return null;
  return `Переход: ${b1} → ${b2}`;
}

export function findFreeRooms(
  schedule: ScheduleData | null,
  pairNumber: number,
): Array<{ room: string; building: string }> {
  if (!schedule) return [];
  const allRooms = new Map<string, { room: string; building: string }>();
  const busyKeys = new Set<string>();

  for (const slots of Object.values(schedule.groups)) {
    for (const slot of slots) {
      if (slot.isEmpty || !slot.rawRoom) continue;
      const key = slot.rawRoom.toLowerCase();
      if (!allRooms.has(key)) {
        allRooms.set(key, { room: slot.rawRoom, building: slot.building });
      }
      if (slot.pairNumber === pairNumber) {
        busyKeys.add(key);
      }
    }
  }

  return [...allRooms.entries()]
    .filter(([key]) => !busyKeys.has(key))
    .map(([, val]) => val)
    .sort((a, b) => a.room.localeCompare(b.room, 'ru'));
}
