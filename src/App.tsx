import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  BellRing,
  Building2,
  Check,
  ChevronDown,
  Coffee,
  Copy,
  Download,
  GraduationCap,
  ImagePlus,
  MapPin,
  Moon,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  buildDirectoryIndex, collegeIso, displayDate, publishedGroups, selectDay, roomSessionAt,
  buildTeacherSlots,
  CompactSlotSnapshot,
  computeBreakBetween,
  computeCampusTransition,
  computeLiveStatus,

  DirectoryEntry,
  formatMinutesRemaining,
  formatMinutesToTime,
  formatPairCode,
  formatPairTitle,
  getCourseNumber,
  getInnerBreak,
  getRoomNavHint,
  getVisibleSlots,
  ordinaryRowCoverage, ordinaryTableCoverage, withUnpublishedSlots,
  parseSpanMinutes,
  ScheduleData,
  slotsFingerprint,
  toCompactSnapshots,
  UserRole,
} from './scheduleHelpers';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';
import { useCustomBackground } from './useCustomBackground';
import { dispatchScheduleNotification, useScheduleNotifications } from './useScheduleNotifications';
import { TEACHER_ACCOUNTS } from './teacherAccounts';
import { SettingRow, Sheet } from './ui';
import { PALETTES, readPalette } from './palettes';
import { AnimatedContours } from './AnimatedContours';

import { DateRail, SectionNav, SwipeDay, type AppTab } from './ScheduleMotion';
import './scheduleMotion.css';
import { ExpandPanel, WeeklySchedule, PullRefresh } from './DayPanels';
import './dayInteractions.css';
import { isConfirmedLiveDay, shouldRefreshVisibleSchedule } from './dayInteractions';
import { searchDirectory, canTrackGroupDay, compareConfirmedSlots, roomAvailability, canShowFreeRoomList, verifiedFreeRooms } from './lib/kgkInsights';
import {roomKey,buildingKey} from './lib/roomIdentity';
import {isScheduleData,ownGroupSlots,safeGroupName,validDiffStore,type VerifiedDiffRecord} from './scheduleValidation';
import {calendarDates,calendarViewDate} from './calendarDates';
type DirFilter = 'ALL' | 'GROUPS' | 'FREE_ROOMS' | 'TEACHERS' | 'ROOMS' | 'BUILDING_1' | 'BUILDING_2';

function normGroup(s: string) {
  return s.replace(/\s+/g, '').toUpperCase();
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function readStringArray(key: string, maxItems = 6): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((s) => s.slice(0, 80))
      .slice(0, maxItems);
  } catch {
    return [];
  }
}

function readNotesMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string' && v.trim()) {
        safe[k.slice(0, 120)] = v.slice(0, 500);
      }
    }
    return safe;
  } catch {
    return {};
  }
}

function readCachedSchedule(key: string): ScheduleData | null {
  try {
    const raw=localStorage.getItem(key);
    if(!raw)return null;
    const candidate:unknown=JSON.parse(raw);
    return isScheduleData(candidate)?candidate:null;
  } catch { return null; }
}

type DiffSnapshotRecord=VerifiedDiffRecord;

const DIFF_STORE_KEY = 'kgk_diff_store_v2';
const LAST_SEEN_DATE_KEY = 'kgk_last_seen_date';
const LAST_NOTIFIED_SIG_KEY = 'kgk_last_notified_sig_v2';

function readDiffStore(): Record<string, DiffSnapshotRecord> {
  try { return validDiffStore(JSON.parse(localStorage.getItem(DIFF_STORE_KEY)??'null')); }
  catch { return {}; }
}

function writeDiffStore(store: Record<string, DiffSnapshotRecord>) {
  try {
    // Keep at most 20 most recent snapshot entries to bound localStorage usage
    const entries = Object.entries(store);
    const trimmed = entries.length > 20 ? Object.fromEntries(entries.slice(-20)) : store;
    localStorage.setItem(DIFF_STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const [isDark, setIsDark] = useState(() => localStorage.getItem('kgk_theme') === 'dark');
  const [payload, setSchedule] = useState<ScheduleData | null>(() => readCachedSchedule('kgk_cached_schedule'));
  const [isCachedFallback, setIsCachedFallback] = useState(!!payload);
  const [pickedDate,setPickedDate]=useState<string|null>(null);
  const [loading, setLoading] = useState(true);
  const requestInFlight = useRef(false);
  const mainRef = useRef<HTMLElement>(null);
  const [error, setError] = useState('');
  // A teacher role is restored only from a server-verified HttpOnly session, never from localStorage.
  const [userRole, setUserRole] = useState<UserRole>('STUDENT');
  const [teacherSession, setTeacherSession] = useState<{ teacher: string } | null>(null);
  const [showTeacherLogin, setShowTeacherLogin] = useState(false);
  const [teacherLoginName, setTeacherLoginName] = useState<string>(TEACHER_ACCOUNTS[0]);
  const [teacherCode, setTeacherCode] = useState('');
  const [teacherLoginError, setTeacherLoginError] = useState('');
  const [teacherLoginBusy, setTeacherLoginBusy] = useState(false);
  const [noticeTarget, setNoticeTarget] = useState<{ group: string; pairNumber: number } | null>(null);
  const [noticeText, setNoticeText] = useState('Сегодня пары не будет.');
  const [noticeSending, setNoticeSending] = useState(false);
  const [noticeFeedback, setNoticeFeedback] = useState('');
  const [zipBusy, setZipBusy] = useState<'' | 'web' | 'android'>('');
  const [zipStatus, setZipStatus] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState('');
  const [pushSavedGroup, setPushSavedGroup] = useState<string>(() => localStorage.getItem('kgk_push_group') || '');
  const [selectedGroup, setSelectedGroup] = useState<string | null>(() => {
    const fromNotification = new URLSearchParams(window.location.search).get('group');
    return safeGroupName(fromNotification) ?? safeGroupName(localStorage.getItem('kgk_group'));
  });
  const [selectedTeacher, setSelectedTeacher] = useState<string | null>(() => localStorage.getItem('kgk_teacher'));
  const [favoriteGroups, setFavoriteGroups] = useState<string[]>(() => readStringArray('kgk_favs',6).flatMap(g=>safeGroupName(g)??[]));
  const [favoriteTeachers, setFavoriteTeachers] = useState<string[]>(() =>
    readStringArray('kgk_fav_teachers', 6),
  );
  const [notesMap, setNotesMap] = useState<Record<string, string>>(() => readNotesMap('kgk_notes'));
  const [activeTab, setActiveTab] = useState<AppTab>('SCHEDULE');
  useEffect(()=>{mainRef.current?.scrollTo(0,0);},[activeTab]);
  const [showGroupSheet, setShowGroupSheet] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [palette, setPalette] = useState(readPalette);
  const [pickerTab, setPickerTab] = useState<UserRole>(userRole);
  const [editingNote, setEditingNote] = useState<{ key: string; title: string; text: string } | null>(null);

  // Directory state
  const [dirQuery, setDirQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<DirFilter>('ALL');
  const [selectedDirEntry, setSelectedDirEntry] = useState<DirectoryEntry | null>(null);
  const [selectedFreePair, setSelectedFreePair] = useState<number>(1);

  // Groups tab state
  const [groupQuery, setGroupQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState<number | null>(null);
  const [sheetQuery, setSheetQuery] = useState('');
  const [sheetCourse, setSheetCourse] = useState<number | null>(null);

  // Time simulator state (null = real clock)
  const [simMinutes, setSimMinutes] = useState<number | null>(null);
  const [nowDate, setNowDate] = useState(() => new Date());
  const todayIso=collegeIso(nowDate);
  const allGroups=useMemo(()=>publishedGroups(payload),[payload]);
  const activeGroup=selectedGroup??(allGroups.length===1?allGroups[0]:null);
  const railDates=useMemo(()=>calendarDates(payload,todayIso,
    activeTab==='GROUPS'||activeTab==='DIRECTORY'?'institution':
    activeTab==='SCHEDULE'&&userRole==='STUDENT'?{group:activeGroup}:'ordinary'
  ),[payload,todayIso,activeTab,userRole,activeGroup]);
  const viewDate=calendarViewDate(railDates,pickedDate,todayIso);
  // Derived date is already valid on this render; clear invalid persisted
  // choices so returning to an earlier scope cannot resurrect another group’s date.
  useEffect(()=>{
    if(pickedDate!==null&&pickedDate!==viewDate){
      setPickedDate(previous=>previous===pickedDate?null:previous);
      setSelectedDirEntry(null);
    }
  },[pickedDate,viewDate]);
  const dataExpired=!!payload && (!payload.fetchedAtMs || (nowDate.getTime()-payload.fetchedAtMs>300_000||payload.fetchedAtMs-nowDate.getTime()>60_000));
  const schedule=useMemo(()=> {
    const day=selectDay(payload,viewDate);
    return day ? {...day,stale:!!day.stale || isCachedFallback || dataExpired} : null;
  },[payload,viewDate,isCachedFallback,dataExpired]);
  const pickDate=(date:string)=>{
    if(!railDates.includes(date))return;
    setPickedDate(date===todayIso?null:date);setSelectedDirEntry(null);
  };
  const [copiedKey, setCopiedKey] = useState('');

  // Schedule diff & notifications state
  const [diffStore, setDiffStore] = useState<Record<string, DiffSnapshotRecord>>(() => readDiffStore());
  const [newDayNotice, setNewDayNotice] = useState('');
  const { notifySupported, notifyEnabled, noticeHint, clearNoticeHint, toggleNotifications } =
    useScheduleNotifications();
  const lastPollAtRef = useRef<number>(Date.now());
  const lastFreshStampRef=useRef<number|null>(null);

  // Custom background photo state
  const {
    bgImage,
    bgDim,
    setBgDim,
    bgBlur,
    setBgBlur,
    bgError,
    bgProcessing,
    handleSelectBgFile,
    clearBackground,
  } = useCustomBackground();
  const [showBgSheet, setShowBgSheet] = useState(false);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  const applyFetchedSchedule = useCallback((data: ScheduleData, fromBackground = false) => {
    const previous=readCachedSchedule('kgk_cached_schedule');
    if(data.ordinaryUnavailable && !data.fetchedAtMs && previous?.fetchedAtMs) {
      data={...previous,session:data.session,stale:true,ordinaryUnavailable:true};
    }
    if(!data.session?.calendar && previous?.session?.calendar && previous.session.fetchedAtMs
       && Date.now()-previous.session.fetchedAtMs < 86_400_000) {
      data={...data,session:{...previous.session,status:'stale'}};
    }
    setSchedule(data);
    setIsCachedFallback(Boolean(data.stale) || !navigator.onLine || !data.fetchedAtMs || Date.now()-data.fetchedAtMs > 300_000);
    lastPollAtRef.current = Date.now();
    if(!data.stale&&!data.ordinaryUnavailable&&typeof data.fetchedAtMs==='number'&&Date.now()-data.fetchedAtMs<300_000&&data.fetchedAtMs-Date.now()<=60_000) lastFreshStampRef.current=data.fetchedAtMs;
    try {
      localStorage.setItem('kgk_cached_schedule', JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }

    if (data.dateIso) {
      try {
        const prevDate = localStorage.getItem(LAST_SEEN_DATE_KEY);
        if (prevDate && prevDate !== data.dateIso) {
          setNewDayNotice(
            `Появилось расписание на ${data.dateText || data.dateIso}${data.weekdayText ? ` (${data.weekdayText})` : ''}`,
          );
        }
        localStorage.setItem(LAST_SEEN_DATE_KEY, data.dateIso);
      } catch {
        // ignore
      }
    }
    if (fromBackground) {
      // Nothing extra needed here; snapshot effect below handles diff + notification
    }
  }, []);

  const loadSchedule = useCallback(
    async (silent = false) => {
      if (requestInFlight.current) return;
      requestInFlight.current = true;
      lastPollAtRef.current = Date.now(); // attempts too: repeated focus after failure must not hammer the source
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const res = await fetch('/api/schedule',{cache:'no-store'});
        if (!res.ok) throw new Error(`Ошибка загрузки (${res.status})`);
        const candidate:unknown = await res.json();
        if(!isScheduleData(candidate))throw Error('Получено некорректное расписание');
        applyFetchedSchedule(candidate, silent);
        setError('');
      } catch (err) {
        // Also mark the in-memory copy stale when localStorage is full or disabled.
        setIsCachedFallback(true);
        setError(err instanceof Error ? err.message : 'Не удалось загрузить расписание с kumgk.ru');
      } finally {
        requestInFlight.current = false;
        if (!silent) setLoading(false);
      }
    },
    [applyFetchedSchedule],
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/teacher-auth', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => (response.ok ? response.json() : { authenticated: false }))
      .then((data) => {
        if (cancelled) return;
        if (data?.authenticated === true && typeof data.teacher === 'string') {
          setTeacherSession({ teacher: data.teacher });
          setSelectedTeacher(data.teacher);
          localStorage.setItem('kgk_teacher', data.teacher);
          setUserRole('TEACHER');
          localStorage.setItem('kgk_role', 'TEACHER');
        } else {
          setTeacherSession(null);
          setUserRole('STUDENT');
          localStorage.setItem('kgk_role', 'STUDENT');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTeacherSession(null);
          setUserRole('STUDENT');
          localStorage.setItem('kgk_role', 'STUDENT');
        }
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    loadSchedule(false);
  }, [loadSchedule]);

  useEffect(() => {
    const id = setInterval(() => setNowDate(new Date()), 5000);
    return () => clearInterval(id);
  }, []);

  // Visible and connected tabs only; jitter spreads refreshes over the
  // server's existing 2-minute cache, and requestInFlight coalesces local attempts.
  useEffect(() => {
    const canPoll=()=>document.visibilityState==='visible' && navigator.onLine;
    let timer:number|undefined,reconnectTimer:number|undefined;
    const minElapsed=()=>Date.now()-lastPollAtRef.current;
    const poll=()=>{
      if(shouldRefreshVisibleSchedule(Date.now(),lastPollAtRef.current,lastFreshStampRef.current,targetAge,document.visibilityState==='visible',navigator.onLine))void loadSchedule(true);
      timer=window.setTimeout(poll,12_000+Math.round(Math.random()*4_000));
    };
    const targetAge=225_000+Math.round(Math.random()*20_000);
    timer=window.setTimeout(poll,12_000+Math.round(Math.random()*4_000));
    const onVisibility=()=>{if(shouldRefreshVisibleSchedule(Date.now(),lastPollAtRef.current,lastFreshStampRef.current,180_000,document.visibilityState==='visible',navigator.onLine))void loadSchedule(true);};
    const onOffline=()=>{setIsCachedFallback(true);window.clearTimeout(reconnectTimer);};
    const onOnline=()=>{
      window.clearTimeout(reconnectTimer);
      if(canPoll())reconnectTimer=window.setTimeout(()=>{if(canPoll()&&minElapsed()>=9_000)void loadSchedule(true);},Math.max(1_000,10_000-minElapsed()));
    };
    window.addEventListener('offline',onOffline);
    window.addEventListener('online',onOnline);
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>{
      window.clearTimeout(timer);window.clearTimeout(reconnectTimer);
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('offline',onOffline);window.removeEventListener('online',onOnline);
    };
  },[loadSchedule]);

  useEffect(() => {
    if(safeGroupName(selectedGroup)) localStorage.setItem('kgk_group',selectedGroup!);
    else localStorage.removeItem('kgk_group');
  }, [selectedGroup]);

  useEffect(() => {
    localStorage.setItem('kgk_theme', isDark ? 'dark' : 'light');
    localStorage.setItem('kgk_palette', palette);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    document.documentElement.dataset.palette = palette;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.body.style.backgroundColor = bg;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', bg);
    }
  }, [isDark, palette]);

  const switchRole = (role: UserRole) => {
    if (role === 'TEACHER') {
      if (!teacherSession) {
        setTeacherLoginError('');
        setShowTeacherLogin(true);
        return;
      }
      setSelectedTeacher(teacherSession.teacher);
      setUserRole('TEACHER');
      localStorage.setItem('kgk_role', 'TEACHER');
      return;
    }
    setUserRole('STUDENT');
    localStorage.setItem('kgk_role', 'STUDENT');
  };

  const handleTeacherLogin = async () => {
    if (!teacherCode.trim() || teacherLoginBusy) return;
    setTeacherLoginBusy(true);
    setTeacherLoginError('');
    try {
      const response = await fetch('/api/teacher-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', teacher: teacherLoginName, code: teacherCode.trim() }),
      });
      const data = await response.json();
      if (!response.ok || data?.authenticated !== true) {
        throw new Error(data?.error || 'Не удалось войти. Проверьте персональный код.');
      }
      setTeacherSession({ teacher: data.teacher });
      setSelectedTeacher(data.teacher);
      localStorage.setItem('kgk_teacher', data.teacher);
      setUserRole('TEACHER');
      localStorage.setItem('kgk_role', 'TEACHER');
      setPickerTab('TEACHER');
      setTeacherCode('');
      setShowTeacherLogin(false);
      setShowGroupSheet(false);
    } catch (error) {
      setTeacherLoginError(error instanceof Error ? error.message : 'Не удалось войти.');
    } finally {
      setTeacherLoginBusy(false);
    }
  };

  const handleTeacherLogout = async () => {
    try {
      const response = await fetch('/api/teacher-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
      if (!response.ok) throw new Error('logout');
    } catch {
      window.alert('Не удалось завершить сессию. Проверьте подключение и повторите выход.');
      return;
    }
    {
      setTeacherSession(null);
      setUserRole('STUDENT');
      setSelectedTeacher(null);
      localStorage.removeItem('kgk_teacher');
      localStorage.setItem('kgk_role', 'STUDENT');
      setPickerTab('STUDENT');
      setShowGroupSheet(false);
      setNoticeTarget(null);
    }
  };

  const selectGroup = (g: string) => {
    setSelectedGroup(g);
    localStorage.setItem('kgk_group', g);
  };

  const selectTeacherProfile = (t: string) => {
    if (!teacherSession || teacherSession.teacher !== t) return;
    setSelectedTeacher(t);
    localStorage.setItem('kgk_teacher', t);
    setUserRole('TEACHER');
    localStorage.setItem('kgk_role', 'TEACHER');
  };

  const subscribeToGroupPush = async () => {
    if (!activeGroup || pushBusy) return;
    setPushBusy(true);
    setPushFeedback('');
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('В этом браузере push-уведомления не поддерживаются.');
      }
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках браузера.');

      const configResponse = await fetch('/api/push-config', { cache: 'no-store' });
      const config = await configResponse.json();
      if (!configResponse.ok || typeof config.publicKey !== 'string') {
        throw new Error(config.error || 'Push-уведомления ещё не настроены администратором.');
      }
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.publicKey),
        });
      }
      const response = await fetch('/api/push-subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group: activeGroup, subscription: subscription.toJSON() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Не удалось сохранить подписку на группу.');
      setPushSavedGroup(data.group || activeGroup);
      localStorage.setItem('kgk_push_group', data.group || activeGroup);
      setPushFeedback(`Уведомления для группы ${data.group || activeGroup} включены.`);
    } catch (error) {
      setPushFeedback(error instanceof Error ? error.message : 'Не удалось включить уведомления.');
    } finally {
      setPushBusy(false);
    }
  };

  const openNoticeComposer = (group: string, pairNumber: number) => {
    setNoticeTarget({ group, pairNumber });
    setNoticeText('Сегодня пары не будет.');
    setNoticeFeedback('');
  };

  const sendTeacherNotice = async () => {
    if (!noticeTarget || noticeSending) return;
    setNoticeSending(true);
    setNoticeFeedback('');
    try {
      const response = await fetch('/api/teacher-announcement', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...noticeTarget, message: noticeText.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Не удалось отправить уведомление.');
      setNoticeFeedback(data.message || `Отправлено: ${data.sent || 0}`);
    } catch (error) {
      setNoticeFeedback(error instanceof Error ? error.message : 'Не удалось отправить уведомление.');
    } finally {
      setNoticeSending(false);
    }
  };

  const openGroupFromTeacher = (g: string) => {
    setSelectedGroup(g);
    localStorage.setItem('kgk_group', g);
    setUserRole('STUDENT');
    localStorage.setItem('kgk_role', 'STUDENT');
    setActiveTab('SCHEDULE');
  };

  const toggleFavorite = (g: string) => {
    const next = favoriteGroups.includes(g)
      ? favoriteGroups.filter((item) => item !== g)
      : [...favoriteGroups, g].slice(0, 6);
    setFavoriteGroups(next);
    localStorage.setItem('kgk_favs', JSON.stringify(next));
  };

  const toggleFavoriteTeacher = (t: string) => {
    const next = favoriteTeachers.includes(t)
      ? favoriteTeachers.filter((item) => item !== t)
      : [...favoriteTeachers, t].slice(0, 6);
    setFavoriteTeachers(next);
    localStorage.setItem('kgk_fav_teachers', JSON.stringify(next));
  };

  const saveNote = (key: string, text: string) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const trimmed = text.trim().slice(0, 500);
    const next = { ...notesMap };
    if (!trimmed) {
      delete next[key];
    } else {
      next[key] = trimmed;
    }
    setNotesMap(next);
    localStorage.setItem('kgk_notes', JSON.stringify(next));
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const directory = useMemo(() => buildDirectoryIndex(schedule), [schedule]);
  useEffect(()=>{setSelectedDirEntry(entry=>entry ? (entry.isTeacher?directory.teachers:directory.rooms).find(current=>current.id===entry.id)??null : null);},[directory]);
  const allTeachers = useMemo(() => directory.teachers.map((t) => t.name), [directory.teachers]);

  const activeTeacher = selectedTeacher && allTeachers.includes(selectedTeacher)
    ? selectedTeacher
    : (selectedTeacher ?? allTeachers[0] ?? null);

  const isTeacherMode = userRole === 'TEACHER';
  const groupEvents=useMemo(()=>(schedule?.session?.calendar?.events??[]).filter(e=>e.group===activeGroup && e.dateIso>=viewDate).sort((a,b)=>a.dateIso.localeCompare(b.dateIso)||(a.start??'').localeCompare(b.start??'')),[schedule,activeGroup,viewDate]);
  const sessionNote=activeGroup ? schedule?.session?.calendar?.notes[activeGroup] : '';
  const sessionUrl='https://kumgk.ru/raspisanie-zanyatij/raspisanie-sessii';
  const currentEntity = isTeacherMode ? activeTeacher : activeGroup;
  const activeFavorites = isTeacherMode ? favoriteTeachers : favoriteGroups;
  const isCurrentFav = Boolean(currentEntity && activeFavorites.includes(currentEntity));
  const notePrefix = `${schedule?.dateIso ?? 'nodate'}_${isTeacherMode ? 't' : 's'}_${currentEntity ?? ''}`;

  const rawSlots = useMemo(() => {
    if (!schedule) return undefined;
    if (isTeacherMode) {
      return activeTeacher ? buildTeacherSlots(schedule, activeTeacher) : [];
    }
    return ownGroupSlots(schedule.groups,activeGroup);
  }, [schedule, isTeacherMode, activeTeacher, activeGroup]);

  const tableCoverage=useMemo(()=>ordinaryTableCoverage(schedule),[schedule]);
  const coverage=useMemo(()=>isTeacherMode?tableCoverage:ordinaryRowCoverage(schedule,rawSlots,tableCoverage),[isTeacherMode,tableCoverage,schedule,rawSlots]);
  const visibleSlots=useMemo(()=>{const entries=withUnpublishedSlots(schedule,rawSlots);return coverage==='incomplete'?entries:getVisibleSlots(entries);},[schedule,rawSlots,coverage]);
  const activeLessons=useMemo(()=>visibleSlots.filter(s=>!s.isEmpty&&!s.sourceIncomplete),[visibleSlots]);

  const teacherGroupCount = useMemo(
    () => (isTeacherMode ? new Set(activeLessons.flatMap((s) => s.groups ?? [])).size : 0),
    [isTeacherMode, activeLessons],
  );
  const teacherBuildings = useMemo(
    () => (isTeacherMode ? [...new Set(activeLessons.map((s) => s.building).filter(Boolean))] : []),
    [isTeacherMode, activeLessons],
  );

  // Diff snapshot tracking + notifications when selected entity updates
  const snapshotKey =
    schedule && currentEntity
      ? `${schedule.dateIso ?? 'nodate'}_${userRole}_${currentEntity}`
      : null;

  useEffect(() => {
    if (!schedule || !currentEntity || !snapshotKey || !rawSlots || schedule.stale) return;
    const valid = isTeacherMode
      ? Object.keys(schedule.groups).length > 0 && Object.keys(schedule.groups).every(g=>canTrackGroupDay(schedule,g,viewDate))
      : canTrackGroupDay(schedule,currentEntity,viewDate);
    if (!valid) return;
    const nextSnap = toCompactSnapshots(rawSlots);
    const nextFp = slotsFingerprint(nextSnap);
    const persisted = readDiffStore();
    const existing = persisted[snapshotKey];

    if (!existing) {
      const updated = {
        ...persisted,
        [snapshotKey]: { prevSlots: null, currSlots: nextSnap, dismissed: false },
      };
      writeDiffStore(updated);
      setDiffStore(updated);
    } else if (slotsFingerprint(existing.currSlots) !== nextFp) {
      const updated = {
        ...persisted,
        [snapshotKey]: {
          prevSlots: existing.currSlots,
          currSlots: nextSnap,
          dismissed: false,
        },
      };
      writeDiffStore(updated);
      setDiffStore(updated);
    }

    if (notifyEnabled && viewDate===todayIso && !schedule.stale) {
      const sig = `${snapshotKey}|${nextFp}`;
      try {
        const prevSig = localStorage.getItem(LAST_NOTIFIED_SIG_KEY);
        if (prevSig && prevSig !== sig) {
          const prevKeyPart = prevSig.split('|')[0] ?? '';
          const prevDatePart = prevKeyPart.split('_')[0] ?? '';
          const currDatePart = snapshotKey.split('_')[0] ?? '';
          if (prevDatePart !== currDatePart && schedule.dateText) {
            const count = nextSnap.filter((s) => !s.isEmpty).length;
            dispatchScheduleNotification(
              `Новое расписание на ${schedule.dateText}`,
              `${currentEntity}: ${count} пар (${schedule.weekdayText || 'учебный день'})`,
            );
          } else if (
            prevKeyPart === snapshotKey &&
            existing &&
            slotsFingerprint(existing.currSlots) !== nextFp
          ) {
            const diff = compareConfirmedSlots(existing.currSlots, nextSnap, isTeacherMode);
            if (diff.totalChanges > 0) {
              dispatchScheduleNotification(
                `Изменения для ${currentEntity}`,
                diff.items
                  .slice(0, 2)
                  .map((i) => `${i.pairTitle}: ${i.summary}`)
                  .join(' · '),
              );
            }
          }
        }
        localStorage.setItem(LAST_NOTIFIED_SIG_KEY, sig);
      } catch {
        // ignore
      }
    }
  }, [schedule, currentEntity, snapshotKey, rawSlots, notifyEnabled, isTeacherMode, viewDate, todayIso]);

  const scheduleDiff = useMemo(() => {
    const valid = schedule && (isTeacherMode
      ? Object.keys(schedule.groups).length > 0 && Object.keys(schedule.groups).every(g=>canTrackGroupDay(schedule,g,viewDate))
      : canTrackGroupDay(schedule,currentEntity,viewDate));
    if (!snapshotKey || !valid) return { totalChanges: 0, byPair: {}, removed: [], items: [] };
    const rec = diffStore[snapshotKey];
    if (!rec || !rec.prevSlots || rec.dismissed) {
      return { totalChanges: 0, byPair: {}, removed: [], items: [] };
    }
    return compareConfirmedSlots(rec.prevSlots, rec.currSlots, isTeacherMode);
  }, [snapshotKey, diffStore, isTeacherMode, schedule, viewDate, currentEntity]);

  const dismissDiffBanner = () => {
    if (!snapshotKey) return;
    setDiffStore((prevStore) => {
      const rec = prevStore[snapshotKey];
      if (!rec) return prevStore;
      const updated = {
        ...prevStore,
        [snapshotKey]: { ...rec, dismissed: true },
      };
      writeDiffStore(updated);
      return updated;
    });
  };

  const campusStats = useMemo(() => {
    let k1 = 0;
    let k2 = 0;
    for (const r of directory.rooms) {
      if (r.building.includes('1')) k1 += 1;
      else if (r.building.includes('2')) k2 += 1;
    }
    return { k1, k2 };
  }, [directory.rooms]);

  const collegeClock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Yekaterinburg',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(nowDate);
  const [h,m]=collegeClock.split(':').map(Number);
  const realNowMins=h*60+m;
  const effectiveNowMins = viewDate===todayIso ? simMinutes ?? realNowMins : realNowMins;
  const isSimulated = simMinutes !== null && viewDate===todayIso;
  const confirmedDay=isConfirmedLiveDay(schedule,todayIso);
  const isToday=confirmedDay&&coverage==='complete';
  const isBellsToday=confirmedDay&&tableCoverage==='complete';

  const liveStatus = useMemo(
    () => computeLiveStatus(schedule, rawSlots, todayIso, effectiveNowMins, false),
    [schedule, rawSlots, todayIso, effectiveNowMins, isSimulated],
  );

  const copyScheduleDay = () => {
    if (!schedule || activeLessons.length === 0) return;
    const wd = schedule.weekdayText ? ` (${schedule.weekdayText})` : '';
    const header = isTeacherMode
      ? `Расписание преподавателя ${activeTeacher ?? ''} на ${schedule.dateText}${wd}:`
      : `Расписание ${activeGroup ?? ''} на ${schedule.dateText}${wd}:`;
    const lines = activeLessons.map((l) => {
      const who = isTeacherMode ? (l.groups ?? []) : l.teachers;
      const meta = [...who, l.rawRoom].filter(Boolean).join(', ');
      const pLabel = formatPairTitle(l.pairNumber, l.label);
      return `${pLabel} (${l.timeSpan}) · ${l.title}${meta ? ` (${meta})` : ''}`;
    });
    copyText('day_schedule', [header,...(coverage==='incomplete'?['Данные опубликованы не полностью.']:[]), ...lines].join('\n'));
  };

  useEffect(()=>{
    if(schedule?.bells.length&&!schedule.bells.some(b=>b.pairNumber===selectedFreePair)){
      setSelectedFreePair(schedule.bells[0].pairNumber);
    }
  },[schedule,selectedFreePair]);
  const freeRooms = useMemo(() => {
    if (dirFilter !== 'FREE_ROOMS') return [];
    const q = dirQuery.trim().toLowerCase();
    if(!canShowFreeRoomList(schedule, nowDate)) return [];
    return verifiedFreeRooms(schedule, selectedFreePair,nowDate).filter(
      (item) => !q || item.room.toLowerCase().includes(q) || item.building.toLowerCase().includes(q),
    );
  }, [schedule, selectedFreePair, dirQuery, dirFilter, nowDate]);

  const searchResults=useMemo(()=>searchDirectory(dirQuery,allGroups,directory,400),[dirQuery,allGroups,directory]);
  const filteredSearchGroups=useMemo(()=>{
    if(dirFilter !== 'ALL' && dirFilter !== 'GROUPS')return [];
    return dirQuery.trim()
      ? searchResults.filter(r=>r.kind==='group').map(r=>r.name)
      : allGroups;
  },[dirFilter,dirQuery,searchResults,allGroups]);
  const filteredTeachers=useMemo(()=>{
    if(dirFilter!=='ALL' && dirFilter!=='TEACHERS')return [];
    return dirQuery.trim()?searchResults.flatMap(r=>r.kind==='teacher'?[r.entry]:[]):directory.teachers;
  },[dirFilter,dirQuery,searchResults,directory.teachers]);
  const filteredRooms=useMemo(()=>{
    if(dirFilter==='TEACHERS'||dirFilter==='FREE_ROOMS'||dirFilter==='GROUPS')return [];
    const items=dirQuery.trim()?searchResults.flatMap(r=>r.kind==='room'?[r.entry]:[]):directory.rooms;
    return items.filter(r=>dirFilter==='BUILDING_1'?r.building.includes('1'):dirFilter==='BUILDING_2'?r.building.includes('2'):true);
  },[dirFilter,dirQuery,searchResults,directory.rooms]);

  // Dynamic time presets computed from current schedule bells
  const timePresets = useMemo(() => {
    const bells = schedule?.bells ?? [];
    const presets: Array<{ label: string; mins: number }> = [];
    const firstWithHalves = bells.find((b) => getInnerBreak(b.halves) !== null);
    if (firstWithHalves) {
      const span = parseSpanMinutes(firstWithHalves.halves[0]);
      if (span) presets.push({ label: `${formatMinutesToTime(span[0] + 15)} · Идёт пара`, mins: span[0] + 15 });
      const inner = getInnerBreak(firstWithHalves.halves);
      if (inner) {
        presets.push({
          label: `${formatMinutesToTime(inner[0] + 2)} · Перемена ${inner[2]} мин`,
          mins: inner[0] + 2,
        });
      }
    }
    for (let i = 0; i < bells.length - 1; i++) {
      const gap = computeBreakBetween(bells[i].timeSpan, bells[i + 1].timeSpan);
      if (gap) {
        const mid = gap[0] + Math.max(1, Math.floor(gap[2] / 2));
        presets.push({
          label: `${formatMinutesToTime(mid)} · ${gap[2] >= 25 ? 'Обед' : 'Перемена'} ${gap[2]} мин`,
          mins: mid,
        });
      }
    }
    return presets.slice(0, 5);
  }, [schedule]);

  // CSS variables keep the dev-only panels and the PWA helpers in step with the theme.
  const c = {
    bg: 'var(--bg)', surface: 'var(--card)', surfaceMuted: 'var(--soft)', text: 'var(--ink)',
    textSecondary: 'var(--mute)', textSoft: 'var(--ink)', accent: 'var(--green)',
    accentActiveBg: 'var(--green)', accentActiveText: 'var(--on-green)', pine: 'var(--green)',
    border: 'var(--line)', borderSubtle: 'var(--line)', dashedBorder: 'var(--line)',
    primaryBtnBg: 'var(--ink)', primaryBtnText: 'var(--bg)',
  };

  const openTeacherInDir = (teacher: string) => {
    setDirQuery(teacher);
    setDirFilter('TEACHERS');
    const exact = directory.teachers.find((t) => t.name.toLowerCase() === teacher.toLowerCase()) ?? null;
    setSelectedDirEntry(exact);
    setActiveTab('DIRECTORY');
  };

  const openRoomInDir = (room: string, building?:string) => {
    setDirQuery(room);
    setDirFilter('ROOMS');
    const matches=directory.rooms.filter(r=>roomKey(r.name)===roomKey(room) && (!building||buildingKey(r.building)===buildingKey(building)));
    setSelectedDirEntry(matches.length===1?matches[0]:null);
    setActiveTab('DIRECTORY');
  };

  const courses = useMemo(() => {
    const set = new Set<number>();
    for (const g of allGroups) {
      const crs = getCourseNumber(g, schedule?.dateIso ?? null);
      if (crs) set.add(crs);
    }
    return [...set].sort((a, b) => a - b);
  }, [allGroups, schedule?.dateIso]);

  const filteredGroups = useMemo(() => {
    const q = normGroup(groupQuery);
    return allGroups.filter((g) => {
      const matchQ = !q || g.includes(q);
      const matchC = courseFilter === null || getCourseNumber(g, schedule?.dateIso ?? null) === courseFilter;
      return matchQ && matchC;
    });
  }, [allGroups, groupQuery, courseFilter, schedule?.dateIso]);

  const filteredSheetGroups = useMemo(() => {
    const q = normGroup(sheetQuery);
    return allGroups.filter((g) => {
      const matchQ = !q || g.includes(q);
      const matchC = sheetCourse === null || getCourseNumber(g, schedule?.dateIso ?? null) === sheetCourse;
      return matchQ && matchC;
    });
  }, [allGroups, sheetQuery, sheetCourse, schedule?.dateIso]);

  const filteredSheetTeachers = useMemo(() => {
    const q = sheetQuery.trim().toLowerCase();
    return directory.teachers.filter((t) => !q || t.name.toLowerCase().includes(q));
  }, [directory.teachers, sheetQuery]);

  const firstTime = activeLessons[0]?.timeSpan.split('–')[0] ?? '';
  const lastTime = activeLessons[activeLessons.length - 1]?.timeSpan.split('–')[1] ?? '';
  const clockStr = formatMinutesToTime(effectiveNowMins);

  // ───────── View model for the "now" panel ─────────
  const lessonSpans = activeLessons
    .map((slot) => ({ slot, span: parseSpanMinutes(slot.timeSpan) }))
    .filter((x): x is { slot: (typeof activeLessons)[number]; span: [number, number] } => x.span !== null);
  const isLiveDay = isToday && lessonSpans.length > 0;

  const current = isLiveDay
    ? lessonSpans.find((x) => effectiveNowMins >= x.span[0] && effectiveNowMins < x.span[1])
    : undefined;
  const upcoming = isLiveDay ? lessonSpans.find((x) => effectiveNowMins < x.span[0]) : undefined;
  const focus = current ?? upcoming ?? (coverage==='complete' && liveStatus.kind === 'FUTURE_DAY' ? lessonSpans[0] : undefined);
  const focusIndex = focus ? visibleSlots.indexOf(focus.slot) : -1;
  const beforeFocus = focusIndex > 0 ? visibleSlots[focusIndex - 1] : null;
  const focusHint = focus
    ? getRoomNavHint(
        focus.slot,
        beforeFocus,
        beforeFocus ? (computeBreakBetween(beforeFocus.timeSpan, focus.slot.timeSpan)?.[2] ?? null) : null,
      )
    : null;

  let countdown: { mins: number; caption: string } | null = null;
  if (current) {
    const inner = getInnerBreak(current.slot.halves);
    if (inner && effectiveNowMins < inner[0]) {
      countdown = { mins: inner[0] - effectiveNowMins, caption: 'до перемены внутри пары' };
    } else if (inner && effectiveNowMins < inner[1]) {
      countdown = { mins: inner[1] - effectiveNowMins, caption: 'до второй половины' };
    } else {
      countdown = { mins: current.span[1] - effectiveNowMins, caption: upcoming && upcoming.span[0] > current.span[1] ? 'до перемены' : 'до конца пары' };
    }
  } else if (upcoming) {
    countdown = { mins: upcoming.span[0] - effectiveNowMins, caption: 'до начала пары' };
  }

  const dayStart = lessonSpans[0]?.span[0] ?? 0;
  const dayEnd = lessonSpans[lessonSpans.length - 1]?.span[1] ?? 0;
  const dayPercent =
    isToday && dayEnd > dayStart
      ? Math.round(Math.max(0, Math.min(1, (effectiveNowMins - dayStart) / (dayEnd - dayStart))) * 100)
      : 0;
  const groupCourse = getCourseNumber(activeGroup ?? '', schedule?.dateIso ?? null);
  const dateLine = [schedule?.weekdayText, schedule?.dateText].filter(Boolean).join(', ') || 'Расписание';

  const openPicker = () => {
    setPickerTab(userRole);
    setShowGroupSheet(true);
  };
  const scrollToPair = (pair: number) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const item=document.getElementById(`pair-${pair}`), pane=mainRef.current;
    if(item&&pane) pane.scrollTo({top:pane.scrollTop+item.getBoundingClientRect().top-pane.getBoundingClientRect().top-12,behavior:reduce?'auto':'smooth'});
  };
  const editNote = (slot: (typeof visibleSlots)[number]) => {
    const key = `${notePrefix}_${slot.pairNumber}`;
    setEditingNote({
      key,
      title: `${formatPairTitle(slot.pairNumber, slot.label)}: ${slot.title}`,
      text: notesMap[key] ?? '',
    });
  };

  return (
    <div
      className="kgk-app relative text-ink"
      data-photo={bgImage ? 'on' : undefined}
      style={{ backgroundColor: bgImage ? 'transparent' : 'var(--bg)' }}
    >
      {bgImage && (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${bgImage})`,
              filter: bgBlur > 0 ? `blur(${bgBlur}px)` : undefined,
              transform: 'scale(1.06)',
            }}
          />
          <div
            className="absolute inset-0"
            style={{ backgroundColor: isDark ? `rgba(10,14,20,${bgDim / 100})` : `rgba(244,246,249,${bgDim / 100})` }}
          />
        </div>
      )}

      <div className="kgk-shell relative z-10 mx-auto">
        <header
          className="app-header kgk-header z-30 px-4"
          style={{ backgroundColor: 'var(--header)', paddingTop: 'calc(0.5rem + env(safe-area-inset-top))', backdropFilter: 'blur(14px)' }}
        >
          <div className="flex items-center gap-3">
            <img src="/gerb.png" alt="Герб ГАПОУ КГК" className="kgk-header-logo w-auto shrink-0" />
            <button onClick={openPicker} className="min-w-0 flex-1 text-left" aria-label="Сменить группу или преподавателя">
              <span className="flex items-center gap-1.5">
                <span className={`truncate font-display font-semibold ${isTeacherMode ? 'text-base' : 'text-lg'}`}>
                  {currentEntity ?? 'Выберите группу'}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-mute" />
              </span>
              <span className="block truncate text-[13px] text-mute">
                {isTeacherMode ? 'Преподаватель' : groupCourse ? `${groupCourse} курс` : 'Группа'}, {dateLine}
              </span>
            </button>
            <button onClick={() => loadSchedule(false)} disabled={loading} className="icon-btn" aria-label="Обновить расписание">
              <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={() => setShowSettings(true)} className="icon-btn" aria-label="Настройки">
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main ref={mainRef} className="kgk-main px-4 pt-2">
          <PullRefresh surface={mainRef} refresh={()=>loadSchedule(false)} loading={loading} error={error} />
          <OfflineIndicator colors={c} hasCachedData={Boolean(schedule)} />
          {import.meta.env.DEV && (
            <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
              <button
                type="button"
                disabled={Boolean(zipBusy)}
                onClick={async () => {
                  setZipBusy('web');
                  setZipStatus('');
                  try {
                    const res = await fetch('/api/web-zip-b64');
                    const data = (await res.json()) as { base64?: string; filename?: string; error?: string };
                    if (!res.ok || !data.base64) throw new Error(data.error || 'Архив не найден');
                    const bin = atob(data.base64);
                    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
                    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = data.filename || 'web-vercel.zip';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 4000);
                    setZipStatus('web-vercel.zip скачивается');
                  } catch (e) {
                    setZipStatus(e instanceof Error ? e.message : 'Ошибка скачивания');
                  } finally {
                    setZipBusy('');
                  }
                }}
                className="btn-primary !min-h-10 flex-1 !px-3 text-[13px]"
              >
                <Download className="h-4 w-4" />
                {zipBusy === 'web' ? 'Готовим…' : 'PWA + ИИ (ZIP)'}
              </button>
              <button
                type="button"
                disabled={Boolean(zipBusy)}
                onClick={async () => {
                  setZipBusy('android');
                  setZipStatus('');
                  try {
                    const res = await fetch('/api/project-zip-b64');
                    const data = (await res.json()) as { base64?: string; filename?: string; error?: string };
                    if (!res.ok || !data.base64) throw new Error(data.error || 'Архив не найден');
                    const bin = atob(data.base64);
                    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
                    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = data.filename || 'project.zip';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 4000);
                    setZipStatus('project.zip скачивается');
                  } catch (e) {
                    setZipStatus(e instanceof Error ? e.message : 'Ошибка скачивания');
                  } finally {
                    setZipBusy('');
                  }
                }}
                className="chip !min-h-10 flex-1 !px-3 text-[13px]"
              >
                <Download className="h-4 w-4" />
                {zipBusy === 'android' ? 'Готовим…' : 'Android v2.4 (ZIP)'}
              </button>
              {zipStatus && <p className="w-full text-center text-xs text-mute">{zipStatus}</p>}
            </div>
          )}
          {loading && !schedule && (
            <div className="space-y-3" role="status" aria-label="Загружаем расписание">
              <div className="h-56 animate-pulse rounded-[28px] bg-card" />
              <div className="h-24 animate-pulse rounded-2xl bg-card" />
              <div className="h-24 animate-pulse rounded-2xl bg-card" />
            </div>
          )}

          {error && !schedule && (
            <div className="card p-6 text-center">
              <p className="font-semibold">Не удалось загрузить расписание</p>
              <p className="mt-1 text-sm text-mute">{error}</p>
              <button onClick={() => loadSchedule(false)} className="btn-primary mt-4">Повторить загрузку</button>
            </div>
          )}

          {schedule && <>
            {activeTab==='SCHEDULE' && <DateRail dates={railDates} value={viewDate} today={todayIso} onChange={pickDate} />}
            {(schedule.stale || !schedule.session || schedule.session.status!=='current') && <p role="status" className="kgk-data-notice card mb-2 px-3 py-2 text-sm">{schedule.ordinaryUnavailable && !schedule.fetchedAtMs ? 'Обычное расписание недоступно; сведения о сессии показаны отдельно' : schedule.stale ? 'Сохранённая копия расписания' : 'Сведения о сессии не обновлены'}. {schedule.fetchedAtMs ? 'Последняя загрузка пар: '+new Date(schedule.fetchedAtMs).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' (Кумертау).' : 'Время обновления неизвестно.'} {schedule.session?.status==='stale' && schedule.session.fetchedAtMs ? 'Последняя загрузка сессии: '+new Date(schedule.session.fetchedAtMs).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+'. ' : ''}Занятость кабинетов не подтверждена.</p>}
          </>}
          {activeTab === 'SCHEDULE' && schedule && (
            <SwipeDay dates={railDates} value={viewDate} onChange={pickDate}>
              {isSimulated && (
                <button onClick={() => setSimMinutes(null)} className="w-full rounded-2xl bg-alert-soft px-4 py-2.5 text-left text-sm font-medium text-alert">
                  Тестовое время {clockStr}. Нажмите, чтобы вернуть настоящее
                </button>
              )}
              {[
                { text: newDayNotice, close: () => setNewDayNotice('') },
                { text: noticeHint, close: clearNoticeHint },
              ].map(
                (n, i) =>
                  n.text && (
                    <div key={i} className="card flex items-center gap-3 py-2 pl-4 pr-2 text-sm">
                      <span className="flex-1">{n.text}</span>
                      <button onClick={n.close} className="icon-btn" aria-label="Закрыть"><X className="h-4 w-4" /></button>
                    </div>
                  ),
              )}
              {scheduleDiff.totalChanges > 0 && (
                <div className="card border-alert p-4" style={{ borderWidth: 1.5 }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-alert">Изменения в расписании: {scheduleDiff.totalChanges}</span>
                    <button onClick={dismissDiffBanner} className="chip">Понятно</button>
                  </div>
                  <ul className="mt-2 space-y-1 text-sm">
                    {scheduleDiff.items.map((item) => (
                      <li key={item.pairNumber}><strong>{item.pairTitle}:</strong> {item.summary}</li>
                    ))}
                  </ul>
                </div>
              )}

              {activeFavorites.length > 1 && (
                <div className="scroll-x -mx-4 flex gap-2 px-4">
                  {activeFavorites.map((fav) => (
                    <button
                      key={fav}
                      onClick={() => (isTeacherMode ? selectTeacherProfile(fav) : selectGroup(fav))}
                      className="chip" aria-pressed={fav === currentEntity}
                    >
                      {fav}
                    </button>
                  ))}
                </div>
              )}

              {payload && <WeeklySchedule selected={viewDate} available={railDates} payload={{...payload,stale:!!schedule.stale}} group={isTeacherMode?null:activeGroup} teacher={isTeacherMode?activeTeacher:null} onDate={pickDate} />}
              {coverage==='incomplete'&&<p className="kgk-data-notice card px-3 py-2 text-sm" role="status">Расписание опубликовано не полностью. Неизвестные пары и текущие статусы не подтверждены.</p>}
              {activeLessons.length>0 && <section className="hero" aria-label="Учебный день">
                <AnimatedContours />
                <div className="relative">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-semibold">{coverage==='incomplete'?'Неполное расписание':!isToday && schedule.dateIso===todayIso ? 'Сохранённое расписание' : focus ? liveStatus.label : liveStatus.kind === 'FINISHED' ? 'Пары закончились' : liveStatus.label}</span>
                    {isToday && <span className="hero-clock tabular-nums">{clockStr}</span>}
                  </div>

                  {countdown ? (
                    <div className="mt-3">
                      <div className="font-display hero-time font-semibold leading-none tracking-tight tabular-nums">
                        {formatMinutesRemaining(countdown.mins)}
                      </div>
                      <div className="mt-1.5 text-sm hero-mute">{countdown.caption}</div>
                    </div>
                  ) : coverage==='complete' && liveStatus.kind === 'FUTURE_DAY' && firstTime ? (
                    <div className="mt-3">
                      <div className="font-display hero-time font-semibold leading-none tabular-nums">{firstTime}</div>
                      <div className="mt-1.5 text-sm hero-mute">начало первой пары</div>
                    </div>
                  ) : (
                    <p className="mt-3 pr-10 text-base hero-mute">{coverage==='incomplete'?'Показаны только опубликованные пары; текущие статусы не подтверждены':activeLessons.length ? !isToday && schedule.dateIso===todayIso ? 'Текущие статусы не подтверждены — обновите данные' : liveStatus.sublabel : 'В этот день занятий нет'}</p>
                  )}

                  {focus && (
                    <button onClick={() => scrollToPair(focus.slot.pairNumber)} className="hero-subject mt-4 flex w-full items-center justify-between gap-3 text-left">
                      <span className="min-w-0">
                        <span className="block text-[13px] hero-mute">
                          {current ? liveStatus.isHalfBreak ? 'После перемены' : 'Сейчас' : isToday ? 'Дальше' : 'Первая пара'}: {formatPairTitle(focus.slot.pairNumber, focus.slot.label)}
                        </span>
                        <span className="mt-0.5 block text-lg font-semibold leading-snug">{focus.slot.title}</span>
                        {!current && focusHint?.transitionNote && <span className="mt-1 block text-[13px] text-[#FFD27A]">{focusHint.transitionNote}</span>}
                      </span>
                      {focus.slot.rawRoom && (
                        <span className="hero-room">
                          <span className="block text-xl font-bold leading-tight">{focus.slot.room || focus.slot.rawRoom}</span>
                          {focusHint?.building && <span className="block text-xs">{focusHint.building}</span>}
                        </span>
                      )}
                    </button>
                  )}

                  {isToday && lessonSpans.length > 0 && dayEnd > dayStart && (
                    <div className="mt-5">
                      <button
                        onClick={() => focus && scrollToPair(focus.slot.pairNumber)}
                        className="block w-full py-2"
                        aria-label={`Учебный день пройден на ${dayPercent}%`}
                      >
                        <span className="daybar">
                          <span className="daybar-fill" style={{ clipPath: `inset(0 ${100 - dayPercent}% 0 0 round 999px)` }} />
                        </span>
                      </button>
                      <div className="flex justify-between text-xs tabular-nums hero-mute">
                        <span>{firstTime}</span>
                        <span>Прошло {dayPercent}% дня</span>
                        <span>{lastTime}</span>
                      </div>
                    </div>
                  )}
                </div>
              </section>}

              {visibleSlots.length === 0 ? (
                <div className="card p-6 text-center">
                  <Coffee className="mx-auto h-7 w-7 text-green" />
                  <p className="mt-2 font-semibold">{!currentEntity ? 'Выберите свою группу' : coverage==='incomplete' ? 'Данные расписания неполные' : coverage==='complete' ? 'В опубликованной таблице пар нет' : 'Обычные пары не опубликованы'}</p>
                  <p className="mt-1 text-sm text-mute">
                    {currentEntity ? currentEntity+' · '+schedule.dateText+'. Проверьте сессию и практику отдельно.' : 'Покажем только ваше расписание, без пар других групп.'}
                  </p>
                  <button onClick={openPicker} className="chip mt-4">{isTeacherMode ? 'Выбрать преподавателя' : 'Выбрать другую группу'}</button>
                </div>
              ) : (
                <ol className="timeline" aria-label="Расписание пар">
                  <li role="presentation" className="mb-3 flex items-center justify-between">
                    <h2 className="text-xl font-bold tracking-tight">Расписание</h2>
                    <span className="text-sm font-medium text-mute">{coverage==='incomplete'?'Опубликовано':'Всего пар'} · {activeLessons.length}</span>
                  </li>
                  {visibleSlots.map((slot, idx) => {
                    const prevSlot = idx > 0 ? visibleSlots[idx - 1] : null;
                    const gap = prevSlot ? computeBreakBetween(prevSlot.timeSpan, slot.timeSpan) : null;
                    const isBreakNow = gap ? isToday && effectiveNowMins >= gap[0] && effectiveNowMins < gap[1] : false;
                    const transition = coverage==='complete'?computeCampusTransition(prevSlot, slot, gap?.[2] ?? null):null;
                    const span = parseSpanMinutes(slot.timeSpan);
                    const isNow = !slot.isEmpty && !slot.sourceIncomplete && current?.slot === slot;
                    const isNext = !current && upcoming?.slot === slot;
                    const isPast = isToday && span !== null && effectiveNowMins >= span[1];
                    const inner = getInnerBreak(slot.halves);
                    const note = notesMap[`${notePrefix}_${slot.pairNumber}`] ?? '';
                    const diff = scheduleDiff.byPair[slot.pairNumber];
                    const hint = getRoomNavHint(slot, prevSlot, gap?.[2] ?? null);
                    const [rawStart,rawEnd] = slot.timeSpan.split(/[–—-]/).map(t=>t.trim());
                    const [start,end]=span ? span.map(formatMinutesToTime) : [rawStart||'—',rawEnd||'—'];

                    return (
                      <li key={`${notePrefix}_${slot.pairNumber}`} id={`pair-${slot.pairNumber}`}>
                        {gap && (
                          <div className={`break-label kgk-break-row ${isBreakNow ? 'font-semibold text-green' : 'text-mute'}`}>
                            <div className="text-[13px] leading-[1.45]">
                              {gap[2] >= 25 ? 'Большая перемена' : 'Перемена'} {gap[2]} мин
                              {isBreakNow && `, осталось ${formatMinutesRemaining(gap[1] - effectiveNowMins)}`}
                              {transition && !isPast && <span className="block font-medium text-alert">{transition}</span>}
                            </div>
                          </div>
                        )}
                        <div className="kgk-timeline-row">
                          <div className={`kgk-time-col text-right tabular-nums ${isPast ? 'opacity-50' : ''}`}>
                            <div className={`text-base font-semibold ${isNow || isNext ? 'text-green' : ''}`}>{start}</div>
                            <div className="text-xs text-mute">{end}</div>
                          </div>

                          {slot.sourceIncomplete ? (
                            <div className="min-w-0 flex-1 rounded-xl border border-dashed border-line px-4 py-3 text-sm text-mute" data-unknown-slot="true">
                              <strong className="block text-ink">{formatPairTitle(slot.pairNumber,slot.label)}</strong>Данные пары не подтверждены
                            </div>
                          ) : slot.isEmpty ? (
                            <div className="min-w-0 flex-1 rounded-2xl border border-dashed border-line px-4 py-3.5 text-sm text-mute">
                              <span className="flex items-center gap-2"><Coffee className="h-4 w-4" />{coverage==='complete'?'Окно':'Пустая ячейка в таблице'}, {formatPairTitle(slot.pairNumber, slot.label)}</span>
                              {diff && <span className="mt-1 block text-alert">{diff.summary}</span>}
                            </div>
                          ) : (
                            <article className={`card relative min-w-0 flex-1 overflow-hidden ${isNow ? 'card-now' : ''} ${diff ? 'kgk-change-card' : ''}`}>
                              <div className="px-4 pt-3 pb-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`text-[13px] font-medium ${isNow || isNext ? 'text-green' : 'text-mute'}`}>
                                    {formatPairTitle(slot.pairNumber, slot.label)}
                                    {isNow ? liveStatus.isHalfBreak?', перемена внутри пары':', идёт' : isNext ? ', следующая' : isPast ? ', прошла' : ''}
                                  </span>
                                  <button onClick={() => editNote(slot)} className="icon-btn -my-2 -mr-2" aria-label={note ? 'Изменить заметку' : 'Добавить заметку'}>
                                    <Pencil className="h-4 w-4 text-mute" />
                                  </button>
                                </div>
                                <ExpandPanel title={slot.title} meta={[slot.timeSpan,slot.room||slot.rawRoom].filter(Boolean).join(' · ')}>
                                  <div className="kgk-lesson-detail">
                                    <p><strong className="text-ink">Время:</strong> {slot.timeSpan}</p>
                                    {slot.details.length > 0 && <p className="mt-1">{slot.details.join(', ')}</p>}
                                    {slot.halves.length > 1 && <p className="mt-1">Половины: {slot.halves.join(' и ')}{inner ? `, перемена ${inner[2]} мин` : ''}</p>}
                                    <div className="mt-2">
                                      <strong className="text-ink">{isTeacherMode?'Группы:':'Преподаватель:'}</strong>
                                      {isTeacherMode ? (slot.groups?.length ? slot.groups.map(grp=><button key={grp} onClick={()=>openGroupFromTeacher(grp)} className="link-btn flex"><Users className="h-3.5 w-3.5 shrink-0"/>{grp}</button>) : ' не указано')
                                        : slot.teachers.length ? slot.teachers.map(t=><button key={t} onClick={()=>openTeacherInDir(t)} className="link-btn flex"><User className="h-3.5 w-3.5 shrink-0"/>{t}</button>) : ' не указан'}
                                    </div>
                                    {slot.rawRoom ? <button onClick={()=>openRoomInDir(slot.rawRoom,slot.sourceBuilding ?? hint?.building ?? slot.building)} className={`room-tag ${isNow?'room-tag-now':''}`}><MapPin className="h-4 w-4 shrink-0"/><span>{slot.room||slot.rawRoom}</span>{hint?.building&&<span>{hint.building}</span>}</button> : <p className="mt-2">Аудитория не указана</p>}
                                  </div>
                                </ExpandPanel>
                                {diff&&<p className="mt-2 rounded-xl bg-alert-soft px-3 py-1.5 text-[13px] text-alert"><strong>{diff.badges.join(', ')}.</strong> {diff.summary}</p>}
                              </div>
                              {note&&<button onClick={()=>editNote(slot)} className="mx-4 mb-2 block w-[calc(100%-2rem)] rounded-xl bg-soft px-3 py-2 text-left text-[13px]">{note}</button>}
                            </article>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              {!isTeacherMode && activeGroup && <section className="card p-4">
                <h2 className="font-semibold">Сессия и практика · {activeGroup}</h2>
                {groupEvents.slice(0,3).map((e,i)=><p key={i} className="mt-2 text-sm"><strong>{displayDate(e.dateIso)}{e.start?' · '+e.start:''}</strong><br/>{e.title} · {[e.room,e.building].filter(Boolean).join(', ') || 'место не указано'}</p>)}
                {sessionNote && <p className="mt-2 text-sm">Примечание колледжа: {sessionNote}</p>}
                {!groupEvents.length && !sessionNote && <p className="mt-2 text-sm">Нет опубликованных здесь сведений на эту дату или позже.</p>}
                <a className="mt-2 inline-block underline text-sm" href={sessionUrl} target="_blank" rel="noreferrer">Расписание сессии колледжа</a>
              </section>}
              {isTeacherMode && teacherSession && viewDate===todayIso && !isToday && <p className="card p-3 text-sm text-mute">Сообщения преподавателя доступны после загрузки полного актуального расписания на сегодня.</p>}
              {isTeacherMode && teacherSession && isToday && (
                <section className="card p-4">
                  <h2 className="font-semibold">Сообщить группе</h2>
                  <p className="mt-0.5 text-[13px] text-mute">Вы вошли как {teacherSession.teacher} — писать можно только группам своих пар.</p>
                  <div className="mt-2 divide-y divide-line">
                    {activeLessons.flatMap((lesson) =>
                      (lesson.groups ?? []).map((group) => (
                        <div key={`${lesson.pairNumber}-${group}`} className="flex items-center gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold">{group}, {formatPairTitle(lesson.pairNumber)}</div>
                            <div className="truncate text-[13px] text-mute">{lesson.timeSpan} {lesson.title}</div>
                          </div>
                          <button onClick={() => openNoticeComposer(group, lesson.pairNumber)} className="btn-primary shrink-0">Написать</button>
                        </div>
                      )),
                    )}
                    {activeLessons.every((l) => !l.groups?.length) && <p className="py-2 text-sm text-mute">Сегодня в расписании нет групп для сообщений.</p>}
                  </div>
                </section>
              )}

              {!isTeacherMode && activeGroup && pushSavedGroup !== activeGroup && (
                <section className="card flex items-center gap-3 p-4">
                  <BellRing className="h-5 w-5 shrink-0 text-green" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">Сообщения от преподавателей</div>
                    <p className="text-[13px] text-mute">Узнавайте об отмене и переносе пар</p>
                  </div>
                  <button onClick={subscribeToGroupPush} disabled={pushBusy} className="btn-primary shrink-0">
                    {pushBusy ? 'Подключаем…' : 'Включить'}
                  </button>
                </section>
              )}
              {pushFeedback && <p className="px-1 text-[13px] text-mute" role="status">{pushFeedback}</p>}
              <div className="flex justify-center"><PWAInstallButton colors={c} /></div>
            </SwipeDay>
          )}

          {activeTab === 'GROUPS' && (
            <div className="kgk-group-page">
              <div className="kgk-title-row"><h1 className="page-title">Группы</h1>{schedule&&<DateRail compact caption="Дата списка групп" dates={railDates} value={viewDate} today={todayIso} onChange={pickDate}/>}</div>
              <label className="search mt-3">
                <Search className="h-5 w-5 text-mute" />
                <input value={groupQuery} onChange={(e) => setGroupQuery(e.target.value)} maxLength={80} placeholder="Например, 1ТОР-25" aria-label="Найти группу" />
              </label>
              <div className="scroll-x -mx-4 mt-3 flex gap-2 px-4">
                <button onClick={() => setCourseFilter(null)} className="chip" aria-pressed={courseFilter === null}>Все курсы</button>
                {courses.map((crs) => (
                  <button key={crs} onClick={() => setCourseFilter(crs)} className="chip" aria-pressed={courseFilter === crs}>{crs} курс</button>
                ))}
              </div>
              {filteredGroups.length === 0 && <p className="card mt-4 p-5 text-center text-sm text-mute">Группа не найдена в опубликованных списках. Проверьте название или <a className="underline" href={sessionUrl} target="_blank" rel="noreferrer">откройте расписание сессии</a>.</p>}
              {[...courses, null].map((crs) => {
                const list = filteredGroups.filter((g) => getCourseNumber(g, schedule?.dateIso ?? null) === crs);
                if (!list.length) return null;
                return (
                  <section key={crs ?? 'other'} className="mt-5">
                    <h2 className="mb-2 font-semibold">{crs ? `${crs} курс` : 'Другие'}</h2>
                    <div className="grid grid-cols-2 gap-2.5">
                      {list.map((g) => {
                        const groupRow=schedule?ownGroupSlots(schedule.groups,g):undefined;
                        const groupCoverage=ordinaryRowCoverage(schedule,groupRow,tableCoverage);
                        const lessons=(groupRow??[]).filter(s=>!s.isEmpty&&!s.sourceIncomplete);
                        const isFav = favoriteGroups.includes(g);
                        return (
                          <div key={g} className={`card relative ${g === activeGroup ? 'card-now' : ''}`}>
                            <button
                              onClick={() => { selectGroup(g); switchRole('STUDENT'); setActiveTab('SCHEDULE'); mainRef.current?.scrollTo(0, 0); }}
                              className="block w-full p-3.5 text-left"
                            >
                              <span className="block truncate pr-7 text-[17px] font-semibold">{g}</span>
                              <span className="mt-1 block text-[13px] text-mute">
                                {lessons.length ? `${groupCoverage==='complete'?'Пар':'Опубликовано пар'}: ${lessons.length}, с ${lessons[0].timeSpan.split('–')[0]}${groupCoverage==='incomplete'?' · данные неполные':''}` : groupCoverage==='complete'?'Нет обычных пар в таблице':groupCoverage==='incomplete'?'Данные неполные':'Обычные пары не опубликованы'}
                              </span>
                            </button>
                            <button onClick={() => toggleFavorite(g)} className="icon-btn absolute right-0.5 top-1" aria-label="Избранное" aria-pressed={isFav}>
                              <Star className={`h-4 w-4 ${isFav ? 'fill-current text-green' : 'text-mute'}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}

          {activeTab === 'DIRECTORY' && (
            <div className="kgk-directory-page">
              <div className="kgk-title-row"><h1 className="page-title">Поиск</h1>{schedule&&<DateRail compact caption="Дата поиска" dates={railDates} value={viewDate} today={todayIso} onChange={pickDate}/>}</div>
              <label className="search mt-3">
                <Search className="h-5 w-5 text-mute" />
                <input value={dirQuery} onChange={(e) => { setDirQuery(e.target.value); setSelectedDirEntry(null); }} maxLength={80} placeholder="Группа, преподаватель, кабинет" aria-label="Поиск групп, преподавателей и аудиторий" />
                {dirQuery && <button onClick={() => setDirQuery('')} className="icon-btn -mr-3" aria-label="Очистить"><X className="h-4 w-4" /></button>}
              </label>
              <div className="kgk-filter-bar" role="group" aria-label="Категории поиска">
                {([['ALL','Все'],['GROUPS','Группы'],['TEACHERS','Преподаватели'],['ROOMS','Аудитории'],['FREE_ROOMS','Свободные']] as Array<[DirFilter,string]>).map(([key,label])=>(
                  <button type="button" key={key} className="kgk-filter-tab" aria-pressed={dirFilter===key || (key==='ROOMS' && (dirFilter==='BUILDING_1'||dirFilter==='BUILDING_2'))} onClick={()=>{setDirFilter(key);setSelectedDirEntry(null)}}>{label}</button>
                ))}
              </div>
              {(dirFilter==='ROOMS'||dirFilter==='BUILDING_1'||dirFilter==='BUILDING_2')&&<div className="kgk-campus-bar" role="group" aria-label="Корпуса">
                {([['ROOMS','Все корпуса'],['BUILDING_1',`Корпус 1 · ${campusStats.k1}`],['BUILDING_2',`Корпус 2 · ${campusStats.k2}`]] as Array<[DirFilter,string]>).map(([key,label])=><button type="button" key={key} className="kgk-campus-tab" aria-pressed={dirFilter===key} onClick={()=>setDirFilter(key)}>{label}</button>)}
              </div>}


              {dirFilter === 'FREE_ROOMS' ? (
                <div className="mt-4">
                  <div className="kgk-free-toolbar"><label htmlFor="kgk-free-pair" className="text-sm font-semibold">Пара</label>
                    <select id="kgk-free-pair" value={selectedFreePair} onChange={e=>setSelectedFreePair(Number(e.target.value))} disabled={!schedule?.bells.length}>
                      {(schedule?.bells ?? []).map(b=><option key={b.pairNumber} value={b.pairNumber}>{formatPairTitle(b.pairNumber,b.label)} · {b.timeSpan}</option>)}
                    </select>
                  </div>
                  <p className="kgk-free-status mb-2 mt-3 font-semibold" role="status">{canShowFreeRoomList(schedule,nowDate) ? <><span>Без занятий по данным колледжа на выбранной паре</span><strong className="text-green tabular-nums">{freeRooms.length}</strong></> : 'Нет актуальных данных для проверки кабинетов'}</p>
                  <div className="kgk-free-grid">
                    {freeRooms.map((fr) => (
                      <button key={fr.room+"|"+fr.building} onClick={()=>{const match=directory.rooms.find(r=>roomKey(r.name)===roomKey(fr.room)&&buildingKey(r.building)===buildingKey(fr.building)); if(match){setSelectedDirEntry(match);}else{openRoomInDir(fr.room,fr.building);}}} className="kgk-free-card">
                        <span className="block font-semibold">{fr.room.split(" · ")[0]}</span>
                        <span className="block text-xs text-mute">{fr.building || 'корпус не указан'}</span>
                        <span className="kgk-room-countdown">Сейчас: {roomAvailability(schedule,fr.room,fr.building,nowDate).label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {filteredSearchGroups.length>0&&<section className="kgk-result-section">
                    <div className="kgk-section-heading"><h2>Группы <span>{filteredSearchGroups.length}</span></h2>{dirFilter==='ALL'&&!dirQuery.trim()&&filteredSearchGroups.length>4&&<button type="button" onClick={()=>setDirFilter('GROUPS')}>Все группы</button>}</div>
                    <div className="kgk-result-list">{(dirFilter==='ALL'&&!dirQuery.trim()?filteredSearchGroups.slice(0,4):filteredSearchGroups).map(g=><button key={g} onClick={()=>{openGroupFromTeacher(g);mainRef.current?.scrollTo(0,0)}} className="kgk-result-row">
                      <span className="avatar"><Users className="h-4 w-4"/></span><span className="min-w-0 flex-1 font-medium">{g}</span><ArrowRight className="h-4 w-4 text-mute"/>
                    </button>)}</div>
                  </section>}
                  {[
                    { title: 'Преподаватели', items: filteredTeachers, Icon: User, prefix: 'Пары', filter:'TEACHERS' as DirFilter },
                    { title: 'Аудитории', items: filteredRooms, Icon: Building2, prefix: 'Обычные пары', filter:'ROOMS' as DirFilter },
                  ].map(({ title, items, Icon, prefix, filter }) =>
                    items.length > 0 ? (
                      <section key={title} className="kgk-result-section">
                        <div className="kgk-section-heading"><h2>{title} <span>{items.length}</span></h2>{dirFilter==='ALL'&&!dirQuery.trim()&&items.length>4&&<button type="button" onClick={()=>setDirFilter(filter)}>Все</button>}</div>
                        <div className="kgk-result-list">
                          {(dirFilter==='ALL'&&!dirQuery.trim()?items.slice(0,4):items).map((e) => (
                            <button key={e.id} onClick={() => setSelectedDirEntry(e)} className="kgk-result-row">
                              <span className="avatar"><Icon className="h-4 w-4" /></span>
                              <span className="min-w-0 flex-1">
                                <span className="kgk-result-name">{e.name}{!e.isTeacher && e.building && !e.name.includes(e.building) ? ' · '+e.building:''}</span>
                                <span className="kgk-result-meta">{prefix}: {[...new Set(e.slots.map((s) => formatPairCode(s.pairNumber, s.label).replace(/^0/, '')))].join(', ') || (tableCoverage==='complete'?'нет в таблице':'данные не подтверждены')}</span>
                                {!e.isTeacher && <span className="kgk-room-countdown">Сейчас: {roomAvailability(schedule,e.name,e.building,nowDate).label}</span>}
                              </span>
                              <ArrowRight className="h-4 w-4 text-mute" />
                            </button>
                          ))}
                        </div>
                      </section>
                    ) : null,
                  )}
                  {filteredSearchGroups.length + filteredTeachers.length + filteredRooms.length === 0 && <p className="card mt-4 p-5 text-center text-sm text-mute">Ничего не найдено. Попробуйте номер группы, фамилию или номер аудитории.</p>}
                </>
              )}
            </div>
          )}

          {activeTab === 'BELLS' && (
            <div className="kgk-bells-page">
              <div className="kgk-title-row"><h1 className="page-title">Звонки</h1>{schedule&&<DateRail compact dates={railDates} value={viewDate} today={todayIso} onChange={pickDate}/>}</div>
              <ol className="card mt-3 overflow-hidden">
                {(schedule?.bells ?? []).map((bell, idx, arr) => {
                  const span = parseSpanMinutes(bell.timeSpan);
                  const active = isBellsToday && span ? effectiveNowMins >= span[0] && effectiveNowMins < span[1] : false;
                  const inner = getInnerBreak(bell.halves);
                  const next = arr[idx + 1];
                  const gap = next ? computeBreakBetween(bell.timeSpan, next.timeSpan) : null;
                  const gapNow = isBellsToday && gap !== null && effectiveNowMins >= gap[0] && effectiveNowMins < gap[1];
                  return (
                    <li key={`${bell.pairNumber}-${idx}`}>
                      <div className={`flex items-center gap-4 px-4 py-3.5 ${active ? 'bg-green-soft' : ''}`}>
                        <span className={`w-9 font-display text-xl font-semibold ${active ? 'text-green' : 'text-mute'}`}>{bell.pairNumber === 0 ? 'КЧ' : bell.pairNumber}</span>
                        <div className="flex-1">
                          <div className="text-lg font-semibold tabular-nums">{bell.timeSpan}</div>
                          <div className="text-[13px] text-mute tabular-nums">
                            {bell.halves.length >= 2 ? `${bell.halves[0]} и ${bell.halves[1]}` : formatPairTitle(bell.pairNumber, bell.label)}
                            {inner ? `, перемена ${inner[2]} мин` : ''}
                          </div>
                        </div>
                        {active && <span className="text-[13px] font-semibold text-green">идёт</span>}
                      </div>
                      {gap && (
                        <div className={`border-y border-line px-4 py-1.5 text-[13px] ${gapNow ? 'bg-green-soft font-semibold text-green' : 'bg-soft text-mute'}`}>
                          {gap[2] >= 25 ? 'Обед' : 'Перемена'} {gap[2]} мин, {formatMinutesToTime(gap[0])}–{formatMinutesToTime(gap[1])}
                          {gapNow && `, осталось ${formatMinutesRemaining(gap[1] - effectiveNowMins)}`}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-3 text-[13px] text-mute">Время звонков берётся с сайта kumgk.ru.</p>
            </div>
          )}

        </main>

        <SectionNav active={activeTab} onSelect={tab=>{
          setActiveTab(tab);
          if(tab==='SCHEDULE') setPickedDate(null);
          mainRef.current?.scrollTo(0,0);
        }} />
      </div>

      {selectedDirEntry && (
        <Sheet title={selectedDirEntry.name} subtitle={selectedDirEntry.isTeacher ? 'Преподаватель' : ['Аудитория',selectedDirEntry.building].filter(Boolean).join(' · ')} onClose={() => setSelectedDirEntry(null)}>
          <div className="divide-y divide-line">
            {!selectedDirEntry.isTeacher && <p className="pb-3 text-sm font-medium">{roomAvailability(schedule,selectedDirEntry.name,selectedDirEntry.building,nowDate).label}</p>}
            {!selectedDirEntry.isTeacher && (schedule?.session?.calendar?.events??[]).filter(e=>e.dateIso===viewDate && e.room && roomKey(selectedDirEntry.name)===roomKey(e.room) && (!e.building || buildingKey(selectedDirEntry.building)===buildingKey(e.building))).map((e,i)=><p key={i} className="py-2 text-sm"><strong>Сессия{e.start?' · '+e.start:''}</strong>: {e.title} · {e.group}{e.end?' · до '+e.end:' · время окончания не опубликовано'}</p>)}
            {(schedule?.bells ?? []).map((bell) => {
              const exams=!selectedDirEntry.isTeacher ? roomSessionAt(schedule,selectedDirEntry.name,selectedDirEntry.building,bell.timeSpan) : [];
              const matches = selectedDirEntry.slots.filter((s) => s.pairNumber === bell.pairNumber);
              return (
                <div key={bell.pairNumber} className="flex gap-3 py-3">
                  <div className="w-12 shrink-0 text-right tabular-nums">
                    <div className="font-semibold">{bell.timeSpan.split('–')[0]}</div>
                    <div className="text-xs text-mute">{formatPairCode(bell.pairNumber, bell.label).replace(/^0/, '')}{bell.pairNumber ? ' пара' : ''}</div>
                  </div>
                  {matches.length === 0 ? (
                    <span className="text-sm text-mute">{exams.length ? 'Сессия: '+exams.map(e=>e.group+(e.start?' с '+e.start:'')).join(', ')+'; проверьте время окончания' : selectedDirEntry.isTeacher ? tableCoverage==='complete'&&!schedule?.stale?'Нет обычных пар в таблице':'Занятость не подтверждена' : verifiedFreeRooms(schedule,bell.pairNumber,nowDate).some(r=>roomKey(r.room)===roomKey(selectedDirEntry!.name)&&buildingKey(r.building)===buildingKey(selectedDirEntry!.building)) ? 'Нет занятий в опубликованных данных' : 'Занятость не подтверждена'}</span>
                  ) : (
                    <div className="flex-1 space-y-2">
                      {matches.map((m, i) => (
                        <div key={`${m.group}-${i}`} className="flex items-start gap-2">
                          <div className="flex-1">
                            <div className="text-[15px] font-medium leading-snug">{m.title}</div>
                            <div className="text-[13px] text-mute">{(selectedDirEntry.isTeacher ? [m.room, m.building] : [m.building, ...m.teachers]).filter(Boolean).join(', ')}</div>
                          </div>
                          <button onClick={() => { openGroupFromTeacher(m.group); setSelectedDirEntry(null); }} className="chip">{m.group}</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Sheet>
      )}

      {showSettings && (
        <Sheet title="Настройки" onClose={() => setShowSettings(false)}>
          <h3 className="mb-2 text-sm font-semibold">Цвет приложения</h3>
          <div className="mb-3 grid grid-cols-3 gap-2">
            {PALETTES.map((p) => (
              <button key={p.id} onClick={() => setPalette(p.id)} className="swatch" aria-pressed={palette === p.id}>
                <i style={{ background: `linear-gradient(90deg, ${p.colors.join(', ')})` }} />
                {p.name}
              </button>
            ))}
          </div>
          <div className="divide-y divide-line">
            <SettingRow Icon={isDark ? Moon : Sun} title="Тёмная тема" onClick={() => setIsDark(!isDark)} value={isDark ? 'Вкл' : 'Выкл'} />
            <SettingRow Icon={ImagePlus} title="Фон приложения" onClick={() => { setShowSettings(false); setShowBgSheet(true); }} value={bgImage ? 'Своё фото' : 'Обычный'} />
            <SettingRow
              Icon={notifyEnabled ? BellRing : notifySupported === 'denied' ? BellOff : Bell}
              title="Уведомления об изменениях"
              onClick={toggleNotifications}
              value={notifyEnabled ? 'Вкл' : notifySupported === 'denied' ? 'Запрещены' : 'Выкл'}
            />
            {!isTeacherMode && activeGroup && (
              <SettingRow Icon={BellRing} title="Сообщения преподавателей" onClick={subscribeToGroupPush} value={pushBusy ? 'Подключаем…' : pushSavedGroup === activeGroup ? 'Обновить' : 'Включить'} />
            )}
            {activeLessons.length > 0 && (
              <SettingRow Icon={copiedKey === 'day_schedule' ? Check : Copy} title="Скопировать расписание дня" onClick={copyScheduleDay} value={copiedKey === 'day_schedule' ? 'Скопировано' : ''} />
            )}
            {isTeacherMode ? (
              <SettingRow Icon={GraduationCap} title="Режим студента" onClick={() => { switchRole('STUDENT'); setShowSettings(false); }} />
            ) : (
              <SettingRow Icon={User} title={teacherSession ? 'Кабинет преподавателя' : 'Вход для преподавателя'} onClick={() => { setShowSettings(false); switchRole('TEACHER'); }} />
            )}
            {teacherSession && <SettingRow Icon={X} title="Выйти из кабинета" onClick={() => { void handleTeacherLogout(); setShowSettings(false); }} />}
          </div>
          {[noticeHint, pushFeedback].map((m, i) => m && <p key={i} className="mt-2 text-[13px] text-mute" role="status">{m}</p>)}
          <div className="mt-3 flex justify-center"><PWAInstallButton colors={c} /></div>

          <details className="mt-3 rounded-2xl bg-soft px-4 py-3" aria-label="Тест времени расписания">
            <summary className="cursor-pointer text-sm font-semibold">Проверка времени</summary>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="time" aria-label="Выбрать тестовое время"
                value={formatMinutesToTime(simMinutes ?? realNowMins)}
                onChange={(event) => {
                  const [h, m] = event.target.value.split(':').map(Number);
                  if (Number.isFinite(h) && Number.isFinite(m)) setSimMinutes(h * 60 + m);
                }}
                className="min-h-10 rounded-xl border border-line bg-card px-3"
              />
              <button onClick={() => setSimMinutes(null)} className="chip" aria-pressed={!isSimulated}>Настоящее время</button>
              {timePresets.slice(0, 4).map((p) => (
                <button key={p.label} onClick={() => setSimMinutes(p.mins)} className="chip" aria-pressed={simMinutes === p.mins}>{p.label}</button>
              ))}
            </div>
          </details>
        </Sheet>
      )}

      {showGroupSheet && (
        <Sheet title={pickerTab === 'TEACHER' ? 'Преподаватель' : 'Ваша группа'} onClose={() => setShowGroupSheet(false)} tall>
          <div className="segmented">
            <button onClick={() => { setPickerTab('STUDENT'); setSheetQuery(''); }} aria-pressed={pickerTab === 'STUDENT'}>Студент</button>
            <button
              onClick={() => {
                if (!teacherSession) { setTeacherLoginError(''); setShowTeacherLogin(true); return; }
                setPickerTab('TEACHER'); setSheetQuery(''); setSelectedTeacher(teacherSession.teacher);
              }}
              aria-pressed={pickerTab === 'TEACHER'}
            >
              {teacherSession ? 'Моё расписание' : 'Вход преподавателя'}
            </button>
          </div>

          {pickerTab === 'STUDENT' ? (
            <>
              <label className="search mt-3">
                <Search className="h-5 w-5 text-mute" />
                <input value={sheetQuery} onChange={(e) => setSheetQuery(e.target.value)} maxLength={80} placeholder="Например, 2ОИС" aria-label="Найти группу" />
              </label>
              <div className="scroll-x mt-3 flex gap-2">
                <button onClick={() => setSheetCourse(null)} className="chip" aria-pressed={sheetCourse === null}>Все курсы</button>
                {courses.map((crs) => (
                  <button key={crs} onClick={() => setSheetCourse(crs)} className="chip" aria-pressed={sheetCourse === crs}>{crs} курс</button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {filteredSheetGroups.map((g) => (
                  <button
                    key={g}
                    onClick={() => { selectGroup(g); switchRole('STUDENT'); setShowGroupSheet(false); }}
                    className="chip !px-1" aria-pressed={!isTeacherMode && g === activeGroup}
                  >
                    {g}
                  </button>
                ))}
              </div>
              {filteredSheetGroups.length === 0 && <p className="mt-3 text-sm text-mute">Группа не найдена.</p>}
            </>
          ) : (
            filteredSheetTeachers.filter((t) => teacherSession && t.name === teacherSession.teacher).map((t) => (
              <button key={t.id} onClick={() => { selectTeacherProfile(t.name); setShowGroupSheet(false); }} className="card mt-3 flex w-full items-center justify-between p-4 text-left">
                <span className="font-semibold">{t.name}</span>
                <ArrowRight className="h-4 w-4 text-mute" />
              </button>
            ))
          )}
        </Sheet>
      )}

      {showTeacherLogin && (
        <Sheet title="Вход преподавателя" subtitle="Выберите своё ФИО и введите личный код" onClose={() => setShowTeacherLogin(false)}>
          <label className="block text-sm font-medium" htmlFor="teacher-account-select">Преподаватель</label>
          <select id="teacher-account-select" value={teacherLoginName} onChange={(e) => setTeacherLoginName(e.target.value)} className="field">
            {TEACHER_ACCOUNTS.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <label className="mt-3 block text-sm font-medium" htmlFor="teacher-personal-code">Личный код</label>
          <input id="teacher-personal-code" type="password" autoComplete="current-password" value={teacherCode} onChange={(e) => setTeacherCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleTeacherLogin(); }} maxLength={64} className="field" />
          {teacherLoginError && <p className="mt-2 text-sm text-alert" role="alert">{teacherLoginError}</p>}
          <button onClick={() => void handleTeacherLogin()} disabled={teacherLoginBusy || teacherCode.trim().length < 8} className="btn-primary mt-4 w-full">
            {teacherLoginBusy ? 'Проверяем код…' : 'Войти в кабинет'}
          </button>
        </Sheet>
      )}

      {noticeTarget && (
        <Sheet title={`Сообщение группе ${noticeTarget.group}`} subtitle={formatPairTitle(noticeTarget.pairNumber)} onClose={() => setNoticeTarget(null)}>
          <div className="flex flex-wrap gap-2">
            {[['Пары не будет', 'Сегодня пары не будет.'], ['Переносится', 'Занятие переносится. О новой дате сообщу дополнительно.'], ['Начнём позже', 'Занятие начнётся позже. Пожалуйста, ожидайте уточнения.']].map(([label, value]) => (
              <button key={label} onClick={() => setNoticeText(value)} className="chip" aria-pressed={noticeText === value}>{label}</button>
            ))}
          </div>
          <textarea value={noticeText} onChange={(e) => setNoticeText(e.target.value)} maxLength={280} rows={4} aria-label="Текст сообщения" className="field resize-none" />
          <div className="mt-1 text-right text-xs text-mute">{noticeText.length}/280</div>
          {noticeFeedback && <p className="mt-2 text-sm text-green" role="status">{noticeFeedback}</p>}
          <button onClick={() => void sendTeacherNotice()} disabled={noticeSending || noticeText.trim().length < 3} className="btn-primary mt-3 w-full">
            {noticeSending ? 'Отправляем…' : 'Отправить уведомление'}
          </button>
          <p className="mt-2 text-[13px] text-mute">Получат только устройства, подписанные на эту группу.</p>
        </Sheet>
      )}

      {editingNote && (
        <Sheet title="Заметка к занятию" subtitle={editingNote.title} onClose={() => setEditingNote(null)}>
          <textarea value={editingNote.text} onChange={(e) => setEditingNote({ ...editingNote, text: e.target.value })} rows={4} maxLength={500} placeholder="Контрольная работа, что принести…" aria-label="Текст заметки" className="field resize-none" />
          <div className="mt-3 flex gap-2">
            <button onClick={() => { saveNote(editingNote.key, ''); setEditingNote(null); }} className="chip">Очистить</button>
            <button onClick={() => { saveNote(editingNote.key, editingNote.text); setEditingNote(null); }} className="btn-primary flex-1">Сохранить</button>
          </div>
        </Sheet>
      )}

      {showBgSheet && (
        <Sheet title="Фон приложения" subtitle="Своё фото хранится только на этом устройстве" onClose={() => setShowBgSheet(false)}>
          <input ref={bgInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; handleSelectBgFile(file); }} />
          <div className="flex gap-2">
            <button onClick={() => bgInputRef.current?.click()} disabled={bgProcessing} className="btn-primary flex-1">
              <Upload className="h-4 w-4" />{bgProcessing ? 'Обработка фото…' : bgImage ? 'Заменить фото' : 'Выбрать фото'}
            </button>
            {bgImage && <button onClick={clearBackground} className="chip"><Trash2 className="h-4 w-4" />Сбросить</button>}
          </div>
          {bgError && <p className="mt-2 text-sm text-alert">{bgError}</p>}
          {bgImage && (
            <div className="mt-4 space-y-3 text-sm">
              <label className="block">Затемнение или осветление: {bgDim}%
                <input type="range" min={15} max={92} value={bgDim} onChange={(e) => setBgDim(Number(e.target.value))} className="mt-1 w-full" />
              </label>
              <label className="block">Размытие: {bgBlur} px
                <input type="range" min={0} max={16} value={bgBlur} onChange={(e) => setBgBlur(Number(e.target.value))} className="mt-1 w-full" />
              </label>
            </div>
          )}
        </Sheet>
      )}

    </div>
  );
}
