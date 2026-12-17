import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Coffee,
  Copy,
  Download,
  FileCode2,
  GraduationCap,
  ImagePlus,
  MapPin,
  Moon,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  buildDirectoryIndex,
  buildTeacherSlots,
  CompactSlotSnapshot,
  computeBreakBetween,
  computeCampusTransition,
  computeLiveStatus,
  computeScheduleDiff,
  DirectoryEntry,
  findFreeRooms,
  formatMinutesRemaining,
  formatMinutesToTime,
  formatPairCode,
  formatPairTitle,
  getCourseNumber,
  getInnerBreak,
  getRoomNavHint,
  getVisibleSlots,
  parseSpanMinutes,
  ScheduleData,
  slotsFingerprint,
  toCompactSnapshots,
  UserRole,
} from './scheduleHelpers';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';
import { useCustomBackground } from './useCustomBackground';
import { usePWAInstall } from './usePWAInstall';
import { dispatchScheduleNotification, useScheduleNotifications } from './useScheduleNotifications';
import { TEACHER_ACCOUNTS } from './teacherAccounts';

type AppTab = 'SCHEDULE' | 'GROUPS' | 'DIRECTORY' | 'BELLS' | 'CODE';
type DirFilter = 'ALL' | 'FREE_ROOMS' | 'TEACHERS' | 'ROOMS' | 'BUILDING_1' | 'BUILDING_2';

function normGroup(s: string) {
  return s.replace(/\s+/g, '').toUpperCase();
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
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
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      !('groups' in parsed) ||
      !('bells' in parsed)
    ) {
      return null;
    }
    const candidate = parsed as ScheduleData;
    if (!candidate.groups || typeof candidate.groups !== 'object' || !Array.isArray(candidate.bells)) {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

interface DiffSnapshotRecord {
  prevSlots: CompactSlotSnapshot[] | null;
  currSlots: CompactSlotSnapshot[];
  dismissed: boolean;
}

const DIFF_STORE_KEY = 'kgk_diff_store_v1';
const LAST_SEEN_DATE_KEY = 'kgk_last_seen_date';
const LAST_NOTIFIED_SIG_KEY = 'kgk_last_notified_sig';

function readDiffStore(): Record<string, DiffSnapshotRecord> {
  try {
    const raw = localStorage.getItem(DIFF_STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, DiffSnapshotRecord> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (!v || typeof v !== 'object' || !Array.isArray((v as DiffSnapshotRecord).currSlots)) continue;
      out[k.slice(0, 140)] = {
        prevSlots: Array.isArray((v as DiffSnapshotRecord).prevSlots)
          ? (v as DiffSnapshotRecord).prevSlots
          : null,
        currSlots: (v as DiffSnapshotRecord).currSlots,
        dismissed: Boolean((v as DiffSnapshotRecord).dismissed),
      };
    }
    return out;
  } catch {
    return {};
  }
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
  const { isInstalled, isIOS } = usePWAInstall();
  const isDevPreview =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    (window.location.hostname.includes('ais-dev-') ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1');
  const [theme, setTheme] = useState<'light' | 'dark' | 'blue'>(() => {
    const saved = localStorage.getItem('kgk_theme');
    return saved === 'dark' || saved === 'blue' ? saved : 'light';
  });
  const isDark = theme === 'dark';
  const [schedule, setSchedule] = useState<ScheduleData | null>(() => readCachedSchedule('kgk_cached_schedule'));
  const [isCachedFallback, setIsCachedFallback] = useState(false);
  const [loading, setLoading] = useState(true);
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
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState('');
  const [pushSavedGroup, setPushSavedGroup] = useState<string>(() => localStorage.getItem('kgk_push_group') || '');
  const [selectedGroup, setSelectedGroup] = useState<string | null>(() => {
    const fromNotification = new URLSearchParams(window.location.search).get('group');
    return fromNotification || localStorage.getItem('kgk_group');
  });
  const [selectedTeacher, setSelectedTeacher] = useState<string | null>(() => localStorage.getItem('kgk_teacher'));
  const [favoriteGroups, setFavoriteGroups] = useState<string[]>(() => readStringArray('kgk_favs', 6));
  const [favoriteTeachers, setFavoriteTeachers] = useState<string[]>(() =>
    readStringArray('kgk_fav_teachers', 6),
  );
  const [notesMap, setNotesMap] = useState<Record<string, string>>(() => readNotesMap('kgk_notes'));
  const [activeTab, setActiveTab] = useState<AppTab>('SCHEDULE');
  const [showGroupSheet, setShowGroupSheet] = useState(false);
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

  // Android Kotlin files viewer state
  const [androidFiles, setAndroidFiles] = useState<Record<string, string>>({});
  const [activeKtFile, setActiveKtFile] = useState<
    | 'Parser.kt'
    | 'Screens.kt'
    | 'MainActivity.kt'
    | 'ScheduleWidgetProvider.kt'
    | 'ScheduleCheckJobService.kt'
    | 'Theme.kt'
  >('Parser.kt');
  const [copiedKey, setCopiedKey] = useState('');
  const [downloadingZip, setDownloadingZip] = useState<'' | 'android' | 'web'>('');
  const [readyZip, setReadyZip] = useState<{ url: string; kb: number; filename: string } | null>(null);

  // Schedule diff & notifications state
  const [diffStore, setDiffStore] = useState<Record<string, DiffSnapshotRecord>>(() => readDiffStore());
  const [newDayNotice, setNewDayNotice] = useState('');
  const { notifySupported, notifyEnabled, noticeHint, clearNoticeHint, toggleNotifications } =
    useScheduleNotifications();
  const lastPollAtRef = useRef<number>(Date.now());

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
    setSchedule(data);
    setIsCachedFallback(false);
    lastPollAtRef.current = Date.now();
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
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const res = await fetch('/api/schedule');
        if (!res.ok) throw new Error(`Ошибка загрузки (${res.status})`);
        const data: ScheduleData = await res.json();
        applyFetchedSchedule(data, silent);
      } catch (err) {
        if (!silent) {
          let hasCached = false;
          try {
            hasCached = Boolean(localStorage.getItem('kgk_cached_schedule'));
          } catch {
            hasCached = false;
          }
          if (hasCached) {
            setIsCachedFallback(true);
          } else {
            setError(err instanceof Error ? err.message : 'Не удалось загрузить расписание с kumgk.ru');
          }
        }
      } finally {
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
    if (isDevPreview) {
      fetch('/api/android-files')
        .then((r) => r.json())
        .then((d) => {
          if (d?.files) setAndroidFiles(d.files);
        })
        .catch(() => {});
    }
  }, [isDevPreview, loadSchedule]);

  useEffect(() => {
    const id = setInterval(() => setNowDate(new Date()), 5000);
    return () => clearInterval(id);
  }, []);

  // Periodic background refresh for open Web/PWA tabs (every 10 min + on tab focus if stale)
  useEffect(() => {
    const pollId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadSchedule(true);
      }
    }, 10 * 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastPollAtRef.current > 3 * 60 * 1000) {
        loadSchedule(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadSchedule]);

  useEffect(() => {
    if (selectedGroup) {
      localStorage.setItem('kgk_group', selectedGroup);
    }
  }, [selectedGroup]);

  useEffect(() => {
    localStorage.setItem('kgk_theme', theme);
    document.documentElement.dataset.kgkTheme = theme;
    const bg = theme === 'blue' ? '#07182B' : isDark ? '#171716' : '#F7F6F2';
    document.body.style.backgroundColor = bg;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', bg);
    }
  }, [theme, isDark]);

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
      await fetch('/api/teacher-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
    } finally {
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

  const downloadZipArchive = async (
    endpoint: '/api/project-zip-b64' | '/api/web-zip-b64',
    filename: string,
    kind: 'android' | 'web',
  ) => {
    if (downloadingZip) return;
    setDownloadingZip(kind);
    try {
      const res = await fetch(endpoint);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.base64) throw new Error('Пустой ответ сервера');
      const bin = atob(data.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error('Получен некорректный ZIP-файл');
      }
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      if (readyZip?.url) URL.revokeObjectURL(readyZip.url);
      setReadyZip({ url, kb: Math.round(bytes.length / 1024), filename });
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setCopiedKey(`zip_${kind}_ok`);
      setTimeout(() => setCopiedKey(''), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Не удалось скачать ${filename}`);
    } finally {
      setDownloadingZip('');
    }
  };

  const allGroups = useMemo(() => (schedule ? Object.keys(schedule.groups) : []), [schedule]);
  const directory = useMemo(() => buildDirectoryIndex(schedule), [schedule]);
  const allTeachers = useMemo(() => directory.teachers.map((t) => t.name), [directory.teachers]);

  const activeGroup = selectedGroup && allGroups.includes(selectedGroup)
    ? selectedGroup
    : (selectedGroup ?? allGroups[0] ?? null);
  const activeTeacher = selectedTeacher && allTeachers.includes(selectedTeacher)
    ? selectedTeacher
    : (selectedTeacher ?? allTeachers[0] ?? null);

  const isTeacherMode = userRole === 'TEACHER';
  const currentEntity = isTeacherMode ? activeTeacher : activeGroup;
  const activeFavorites = isTeacherMode ? favoriteTeachers : favoriteGroups;
  const isCurrentFav = Boolean(currentEntity && activeFavorites.includes(currentEntity));
  const notePrefix = `${schedule?.dateIso ?? 'nodate'}_${isTeacherMode ? 't' : 's'}_${currentEntity ?? ''}`;

  const rawSlots = useMemo(() => {
    if (!schedule) return undefined;
    if (isTeacherMode) {
      return activeTeacher ? buildTeacherSlots(schedule, activeTeacher) : [];
    }
    return activeGroup ? schedule.groups[activeGroup] : undefined;
  }, [schedule, isTeacherMode, activeTeacher, activeGroup]);

  const visibleSlots = useMemo(() => (rawSlots ? getVisibleSlots(rawSlots) : []), [rawSlots]);
  const activeLessons = useMemo(() => visibleSlots.filter((s) => !s.isEmpty), [visibleSlots]);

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
    if (!schedule || !currentEntity || !snapshotKey || !rawSlots) return;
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

    if (notifyEnabled) {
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
            const diff = computeScheduleDiff(existing.currSlots, nextSnap, isTeacherMode);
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
  }, [schedule, currentEntity, snapshotKey, rawSlots, notifyEnabled, isTeacherMode]);

  const scheduleDiff = useMemo(() => {
    if (!snapshotKey) return { totalChanges: 0, byPair: {}, removed: [], items: [] };
    const rec = diffStore[snapshotKey];
    if (!rec || !rec.prevSlots || rec.dismissed) {
      return { totalChanges: 0, byPair: {}, removed: [], items: [] };
    }
    return computeScheduleDiff(rec.prevSlots, rec.currSlots, isTeacherMode);
  }, [snapshotKey, diffStore, isTeacherMode]);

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

  const todayIso = useMemo(() => {
    const y = nowDate.getFullYear();
    const m = String(nowDate.getMonth() + 1).padStart(2, '0');
    const d = String(nowDate.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, [nowDate]);

  const realNowMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  const effectiveNowMins = simMinutes ?? realNowMins;
  const isSimulated = simMinutes !== null;
  const isToday = isSimulated || schedule?.dateIso === todayIso;

  const liveStatus = useMemo(
    () => computeLiveStatus(schedule, rawSlots, todayIso, effectiveNowMins, isSimulated),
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
    copyText('day_schedule', [header, ...lines].join('\n'));
  };

  const freeRooms = useMemo(() => {
    if (dirFilter !== 'FREE_ROOMS') return [];
    const q = dirQuery.trim().toLowerCase();
    return findFreeRooms(schedule, selectedFreePair).filter(
      (item) => !q || item.room.toLowerCase().includes(q) || item.building.toLowerCase().includes(q),
    );
  }, [schedule, selectedFreePair, dirQuery, dirFilter]);

  const filteredTeachers = useMemo(() => {
    if (dirFilter !== 'ALL' && dirFilter !== 'TEACHERS') return [];
    const q = dirQuery.trim().toLowerCase();
    return directory.teachers.filter(
      (t) =>
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.slots.some((s) => s.title.toLowerCase().includes(q) || s.group.toLowerCase().includes(q)),
    );
  }, [directory.teachers, dirQuery, dirFilter]);

  const filteredRooms = useMemo(() => {
    if (dirFilter === 'TEACHERS' || dirFilter === 'FREE_ROOMS') return [];
    const q = dirQuery.trim().toLowerCase();
    return directory.rooms.filter((r) => {
      const matchesCampus =
        dirFilter === 'BUILDING_1'
          ? r.building.includes('1')
          : dirFilter === 'BUILDING_2'
            ? r.building.includes('2')
            : true;
      const matchesQ =
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.slots.some((s) => s.group.toLowerCase().includes(q) || s.title.toLowerCase().includes(q));
      return matchesCampus && matchesQ;
    });
  }, [directory.rooms, dirQuery, dirFilter]);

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

  // Palette tokens matching Theme.kt
  const hasCustomBg = Boolean(bgImage);
  const c = theme === 'blue'
    ? {
        bg: '#07182B',
        surface: hasCustomBg ? 'rgba(14, 39, 65, 0.88)' : '#102B49',
        surfaceMuted: '#173A5D',
        text: '#EAF6FF',
        textSecondary: '#A7C5DF',
        textSoft: '#C7DFF2',
        accent: '#42B8F5',
        accentActiveBg: '#17699D',
        accentActiveText: '#FFFFFF',
        pine: '#32C6BD',
        border: hasCustomBg ? 'rgba(180, 220, 255, 0.18)' : '#244969',
        borderSubtle: '#1D3B59',
        dashedBorder: '#315675',
        primaryBtnBg: '#DDF3FF',
        primaryBtnText: '#09223A',
      }
    : isDark
    ? {
        bg: '#171716',
        surface: hasCustomBg ? 'rgba(31, 31, 29, 0.86)' : '#1F1F1D',
        surfaceMuted: hasCustomBg ? 'rgba(36, 36, 33, 0.88)' : '#242421',
        text: '#EAE9E4',
        textSecondary: '#A8A69E',
        textSoft: '#C6C4BC',
        accent: '#D58C94',
        accentActiveBg: '#783F46',
        accentActiveText: '#F7F6F2',
        pine: '#7DA896',
        border: hasCustomBg ? 'rgba(255, 255, 255, 0.12)' : '#2A2A27',
        borderSubtle: hasCustomBg ? 'rgba(255, 255, 255, 0.08)' : '#282826',
        dashedBorder: '#33332F',
        primaryBtnBg: '#EAE9E4',
        primaryBtnText: '#171716',
      }
    : {
        bg: '#F7F6F2',
        surface: hasCustomBg ? 'rgba(255, 255, 255, 0.88)' : '#FFFFFF',
        surfaceMuted: hasCustomBg ? 'rgba(236, 234, 228, 0.88)' : '#ECEAE4',
        text: '#252525',
        textSecondary: hasCustomBg ? '#595956' : '#858585',
        textSoft: '#4A4A48',
        accent: '#783F46',
        accentActiveBg: '#783F46',
        accentActiveText: '#F7F6F2',
        pine: '#405C50',
        border: hasCustomBg ? 'rgba(37, 37, 37, 0.12)' : '#E6E4DD',
        borderSubtle: hasCustomBg ? 'rgba(37, 37, 37, 0.08)' : '#EFECE6',
        dashedBorder: '#D6D3CA',
        primaryBtnBg: '#252525',
        primaryBtnText: '#F7F6F2',
      };

  const openTeacherInDir = (teacher: string) => {
    setDirQuery(teacher);
    setDirFilter('TEACHERS');
    const exact = directory.teachers.find((t) => t.name.toLowerCase() === teacher.toLowerCase()) ?? null;
    setSelectedDirEntry(exact);
    setActiveTab('DIRECTORY');
  };

  const openRoomInDir = (room: string) => {
    setDirQuery(room);
    setDirFilter('ROOMS');
    const exact = directory.rooms.find((r) => r.name.toLowerCase() === room.toLowerCase()) ?? null;
    setSelectedDirEntry(exact);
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

  return (
    <div
      className="relative min-h-[100dvh] transition-colors duration-200"
      style={{ backgroundColor: bgImage ? 'transparent' : c.bg, color: c.text }}
    >
      {bgImage && (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
          <div
            className="absolute inset-0 bg-cover bg-center bg-no-repeat transition-[filter] duration-150"
            style={{
              backgroundImage: `url(${bgImage})`,
              filter: bgBlur > 0 ? `blur(${bgBlur}px)` : undefined,
              transform: 'scale(1.06)',
            }}
          />
          <div
            className="absolute inset-0 transition-colors duration-200"
            style={{
              backgroundColor: isDark
                ? `rgba(23, 23, 22, ${bgDim / 100})`
                : `rgba(247, 246, 242, ${bgDim / 100})`,
            }}
          />
        </div>
      )}
      {/* Top Export & Simulator Ribbon (shown only in AI Studio desktop preview) */}
      {isDevPreview && !isInstalled && !isIOS && (
        <div
          className="relative z-20 border-b px-4 py-2.5"
          style={{ backgroundColor: c.surfaceMuted, borderColor: c.border }}
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => downloadZipArchive('/api/web-zip-b64', 'web-vercel.zip', 'web')}
              disabled={Boolean(downloadingZip)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: c.pine, color: '#FFFFFF' }}
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingZip === 'web'
                ? 'Подготовка сайта…'
                : copiedKey === 'zip_web_ok' && readyZip?.filename === 'web-vercel.zip'
                  ? `Сайт скачан (${readyZip.kb} КБ)`
                  : 'Скачать сайт (web-vercel.zip)'}
            </button>
            <button
              onClick={() => downloadZipArchive('/api/project-zip-b64', 'project.zip', 'android')}
              disabled={Boolean(downloadingZip)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingZip === 'android'
                ? 'Подготовка zip…'
                : copiedKey === 'zip_android_ok' && readyZip?.filename === 'project.zip'
                  ? `Android скачан (${readyZip.kb} КБ)`
                  : 'Android project.zip'}
            </button>
            {readyZip && (
              <a
                href={readyZip.url}
                download={readyZip.filename}
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium underline"
                style={{ backgroundColor: c.surface, borderColor: c.pine, color: c.pine }}
              >
                Сохранить {readyZip.filename} ({readyZip.kb} КБ)
              </a>
            )}
            <button
              onClick={() => setActiveTab('CODE')}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors"
              style={{
                backgroundColor: activeTab === 'CODE' ? c.primaryBtnBg : c.surface,
                color: activeTab === 'CODE' ? c.primaryBtnText : c.text,
                borderColor: c.border,
              }}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Код Kotlin (.kt)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>
              Проверка времени:
            </span>
            <button
              onClick={() => setSimMinutes(null)}
              className="rounded-md border px-2 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: simMinutes === null ? c.primaryBtnBg : c.surface,
                color: simMinutes === null ? c.primaryBtnText : c.textSecondary,
                borderColor: c.border,
              }}
            >
              Сейчас
            </button>
            {timePresets.map((p) => (
              <button
                key={p.label}
                onClick={() => setSimMinutes(p.mins)}
                className="rounded-md border px-2 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: simMinutes === p.mins ? c.pine : c.surface,
                  color: simMinutes === p.mins ? '#FFFFFF' : c.textSecondary,
                  borderColor: simMinutes === p.mins ? c.pine : c.border,
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        </div>
      )}

      {/* Public time tester for web and installed PWA */}
      <section
        className="relative z-20 mx-auto my-3 flex max-w-3xl flex-wrap items-center gap-2 rounded-xl border px-3 py-3"
        style={{ backgroundColor: c.surface, borderColor: c.border }}
        aria-label="Тест времени расписания"
      >
        <span className="text-xs font-semibold" style={{ color: c.text }}>ТЕСТ ВРЕМЕНИ</span>
        <input
          type="time"
          aria-label="Выбрать тестовое время"
          value={formatMinutesToTime(simMinutes ?? realNowMins)}
          onChange={(event) => {
            const [hours, minutes] = event.target.value.split(':').map(Number);
            if (Number.isFinite(hours) && Number.isFinite(minutes)) setSimMinutes(hours * 60 + minutes);
          }}
          className="min-h-10 rounded-lg border px-3 text-sm"
          style={{ backgroundColor: c.bg, borderColor: c.border, color: c.text }}
        />
        <button
          type="button"
          onClick={() => setSimMinutes(null)}
          className="min-h-10 rounded-lg px-4 text-xs font-semibold"
          style={{ backgroundColor: c.primaryBtnBg, color: c.primaryBtnText }}
        >
          Реальное время
        </button>
        {timePresets.slice(0, 4).map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => setSimMinutes(preset.mins)}
            className="min-h-10 rounded-lg border px-3 text-xs font-medium"
            style={{
              backgroundColor: simMinutes === preset.mins ? c.pine : c.bg,
              color: simMinutes === preset.mins ? '#FFFFFF' : c.text,
              borderColor: c.border,
            }}
          >
            {preset.label}
          </button>
        ))}
      </section>

      {/* App Shell */}
      <div className="relative z-10 mx-auto flex min-h-[100dvh] max-w-xl flex-col">
        {/* Top App Bar */}
        <header
          className="sticky top-0 z-20 border-b px-5 pb-3 backdrop-blur-md"
          style={{
            backgroundColor: bgImage
              ? isDark
                ? 'rgba(23, 23, 22, 0.76)'
                : 'rgba(247, 246, 242, 0.78)'
              : c.bg,
            borderColor: c.border,
            paddingTop: 'calc(0.75rem + env(safe-area-inset-top))',
          }}
        >
          <div className="flex items-center justify-between">
            <button
              onClick={() => setActiveTab('SCHEDULE')}
              className="flex items-center gap-2.5 rounded-md py-0.5 text-left"
            >
              <img src="/gerb.png" alt="Герб ГАПОУ КГК" className="h-7 w-auto object-contain" />
              <span
                className="text-lg font-medium tracking-tight"
                style={{ fontFamily: 'var(--font-display)', color: c.text }}
              >
                КГК
              </span>
            </button>

            <button
              onClick={() => {
                setPickerTab(userRole);
                setShowGroupSheet(true);
              }}
              className="inline-flex max-w-[210px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium"
              style={{
                backgroundColor: isTeacherMode ? c.accentActiveBg : c.primaryBtnBg,
                color: isTeacherMode ? c.accentActiveText : c.primaryBtnText,
              }}
            >
              <span className="truncate">
                {isTeacherMode ? (activeTeacher ?? 'Выбрать ФИО') : (activeGroup ?? 'Выбрать группу')}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 opacity-80" />
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main
          className="flex-1 px-5 pt-4"
          style={{ paddingBottom: 'calc(6rem + env(safe-area-inset-bottom))' }}
        >
          {activeTab === 'SCHEDULE' && (
            <div className="space-y-4">
              {loading && !schedule && (
                <div
                  className="rounded-lg border p-6 text-center"
                  style={{ backgroundColor: c.surface, borderColor: c.border }}
                >
                  <p className="text-base font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                    Загружаем расписание с kumgk.ru…
                  </p>
                  <p className="mt-1 text-sm" style={{ color: c.textSecondary }}>
                    Парсим актуальную таблицу с учётом «Классного часа» и перемен.
                  </p>
                </div>
              )}

              {error && !schedule && (
                <div
                  className="rounded-lg border p-6 text-center"
                  style={{ backgroundColor: c.surface, borderColor: c.border }}
                >
                  <p className="text-base font-medium">Не удалось загрузить расписание</p>
                  <p className="mt-1 text-sm" style={{ color: c.textSecondary }}>
                    {error}
                  </p>
                  <button
                    onClick={() => loadSchedule(false)}
                    className="mt-4 rounded-lg px-4 py-2 text-xs font-medium"
                    style={{ backgroundColor: c.primaryBtnBg, color: c.primaryBtnText }}
                  >
                    Повторить загрузку
                  </button>
                </div>
              )}

              {schedule && (
                <>
                  {/* Masthead */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {/* Role Switcher */}
                      <div
                        className="inline-flex overflow-hidden rounded-lg border"
                        style={{ backgroundColor: c.surface, borderColor: c.border }}
                      >
                        <button
                          onClick={() => switchRole('STUDENT')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: !isTeacherMode ? c.primaryBtnBg : 'transparent',
                            color: !isTeacherMode ? c.primaryBtnText : c.textSecondary,
                          }}
                        >
                          <GraduationCap className="h-3.5 w-3.5" />
                          <span>Студент</span>
                        </button>
                        <button
                          onClick={() => switchRole('TEACHER')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: isTeacherMode ? c.accentActiveBg : 'transparent',
                            color: isTeacherMode ? c.accentActiveText : c.textSecondary,
                          }}
                        >
                          <User className="h-3.5 w-3.5" />
                          <span>{teacherSession ? 'Кабинет' : 'Я учитель'}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <PWAInstallButton colors={c} />
                        {activeLessons.length > 0 && (
                          <button
                            onClick={copyScheduleDay}
                            className="flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium"
                            style={{ backgroundColor: c.surface, borderColor: c.border, color: c.textSecondary }}
                            title="Скопировать расписание"
                          >
                            {copiedKey === 'day_schedule' ? (
                              <>
                                <Check className="h-3.5 w-3.5" style={{ color: c.pine }} />
                                <span style={{ color: c.pine }}>Скопировано</span>
                              </>
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        {currentEntity && (
                          <button
                            onClick={() =>
                              isTeacherMode
                                ? toggleFavoriteTeacher(currentEntity)
                                : toggleFavorite(currentEntity)
                            }
                            className="flex h-9 w-9 items-center justify-center rounded-lg border"
                            style={{
                              backgroundColor: isCurrentFav ? c.accentActiveBg : c.surface,
                              borderColor: isCurrentFav ? c.accentActiveBg : c.border,
                            }}
                            title="Избранное"
                          >
                            <Star
                              className="h-4 w-4"
                              style={{ color: isCurrentFav ? c.accentActiveText : c.textSecondary }}
                              fill={isCurrentFav ? c.accentActiveText : 'none'}
                            />
                          </button>
                        )}
                        <button
                          onClick={toggleNotifications}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border"
                          style={{
                            backgroundColor: notifyEnabled ? c.accentActiveBg : c.surface,
                            borderColor: notifyEnabled ? c.accentActiveBg : c.border,
                          }}
                          title={
                            notifyEnabled
                              ? 'Уведомления об обновлениях включены'
                              : notifySupported === 'denied'
                                ? 'Уведомления заблокированы в браузере'
                                : 'Включить уведомления об обновлениях'
                          }
                        >
                          {notifyEnabled ? (
                            <BellRing className="h-4 w-4" style={{ color: c.accentActiveText }} />
                          ) : notifySupported === 'denied' ? (
                            <BellOff className="h-4 w-4" style={{ color: c.textSecondary }} />
                          ) : (
                            <Bell className="h-4 w-4" style={{ color: c.textSecondary }} />
                          )}
                        </button>
                        <button
                          onClick={() => loadSchedule(false)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border"
                          style={{ backgroundColor: c.surface, borderColor: c.border }}
                          title="Обновить"
                        >
                          <RefreshCw
                            className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                            style={{ color: c.text }}
                          />
                        </button>
                        <button
                          onClick={() => setShowBgSheet(true)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border"
                          style={{
                            backgroundColor: bgImage ? c.accentActiveBg : c.surface,
                            borderColor: bgImage ? c.accentActiveBg : c.border,
                          }}
                          title="Фон приложения"
                        >
                          <ImagePlus
                            className="h-4 w-4"
                            style={{ color: bgImage ? c.accentActiveText : c.text }}
                          />
                        </button>
                        <button
                          onClick={() => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'blue' : 'light')}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border"
                          style={{ backgroundColor: c.surface, borderColor: c.border }}
                          title="Сменить цветовую тему"
                        >
                          {theme === 'blue' ? (
                            <span className="text-[10px] font-bold" style={{ color: c.accent }}>BLUE</span>
                          ) : isDark ? (
                            <Sun className="h-4 w-4" style={{ color: c.text }} />
                          ) : (
                            <Moon className="h-4 w-4" style={{ color: c.text }} />
                          )}
                        </button>
                      </div>
                    </div>

                    {noticeHint && (
                      <div
                        className="mt-2.5 flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                        style={{ backgroundColor: c.surface, borderColor: c.border, color: c.textSoft }}
                      >
                        <span>{noticeHint}</span>
                        <button onClick={clearNoticeHint} className="shrink-0 opacity-70 hover:opacity-100">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {newDayNotice && (
                      <div
                        className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium"
                        style={{ backgroundColor: c.surface, borderColor: c.pine, color: c.pine }}
                      >
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          <span>{newDayNotice}</span>
                        </div>
                        <button onClick={() => setNewDayNotice('')} className="shrink-0 opacity-80 hover:opacity-100">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {scheduleDiff.totalChanges > 0 && (
                      <div
                        className="mt-2.5 rounded-lg border p-3"
                        style={{ backgroundColor: c.surface, borderColor: c.accent }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium" style={{ color: c.accent }}>
                            Что поменялось · {scheduleDiff.totalChanges}
                          </span>
                          <button
                            onClick={dismissDiffBanner}
                            className="rounded border px-2 py-0.5 text-[11px] font-medium"
                            style={{ borderColor: c.border, color: c.textSecondary }}
                          >
                            Понятно
                          </button>
                        </div>
                        <ul className="mt-1.5 space-y-1 text-xs" style={{ color: c.textSoft }}>
                          {scheduleDiff.items.map((item) => (
                            <li key={item.pairNumber}>
                              <strong style={{ color: c.text }}>{item.pairTitle}:</strong> {item.summary}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="mt-3">
                      <p className="text-xs" style={{ color: c.textSecondary }}>
                        {schedule.dateText || 'Текущая дата'}
                        {schedule.weekdayText ? ` · ${schedule.weekdayText}` : ''}
                      </p>
                      {isCachedFallback && (
                        <p className="mt-0.5 text-[11px]" style={{ color: c.accent }}>
                          Показана сохранённая копия расписания
                        </p>
                      )}
                      {isTeacherMode && !selectedTeacher && activeTeacher && (
                        <button
                          onClick={() => {
                            setPickerTab('TEACHER');
                            setShowGroupSheet(true);
                          }}
                          className="mt-1 text-xs font-medium underline"
                          style={{ color: c.accent }}
                        >
                          Режим преподавателя · выбрать свою фамилию →
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setPickerTab(userRole);
                          setShowGroupSheet(true);
                        }}
                        className="mt-1 block w-full truncate text-left font-medium tracking-tight"
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: isTeacherMode ? '26px' : '34px',
                          lineHeight: 1.15,
                        }}
                      >
                        {currentEntity ?? (isTeacherMode ? 'Преподаватель' : 'Группа')}
                      </button>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}>
                        {isTeacherMode ? (
                          <>
                            <span className="font-medium" style={{ color: c.accent }}>
                              Преподаватель
                            </span>
                            {activeLessons.length > 0 && (
                              <>
                                <span>·</span>
                                <span>
                                  {activeLessons.length}{' '}
                                  {activeLessons.length === 1
                                    ? 'пара'
                                    : activeLessons.length <= 4
                                      ? 'пары'
                                      : 'пар'}
                                </span>
                              </>
                            )}
                            {teacherGroupCount > 0 && (
                              <>
                                <span>·</span>
                                <span>{teacherGroupCount} групп</span>
                              </>
                            )}
                            {teacherBuildings.length > 0 && (
                              <>
                                <span>·</span>
                                <span style={{ color: c.pine }}>{teacherBuildings.join(', ')}</span>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            {getCourseNumber(activeGroup ?? '', schedule.dateIso) && (
                              <span>{getCourseNumber(activeGroup ?? '', schedule.dateIso)} курс</span>
                            )}
                            {activeLessons.length > 0 && (
                              <>
                                <span>·</span>
                                <span>
                                  {activeLessons.length}{' '}
                                  {activeLessons.length === 1
                                    ? 'занятие'
                                    : activeLessons.length <= 4
                                      ? 'занятия'
                                      : 'занятий'}
                                </span>
                              </>
                            )}
                          </>
                        )}
                        {firstTime && lastTime && (
                          <>
                            <span>·</span>
                            <span>
                              {firstTime}–{lastTime}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {!isTeacherMode && activeGroup && (
                      <div className="mt-3 rounded-lg border p-3" style={{ backgroundColor: c.surface, borderColor: c.border }}>
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-medium">Сообщения от преподавателей</div>
                            <p className="mt-0.5 text-[11px]" style={{ color: c.textSecondary }}>
                              Получайте сообщения, адресованные группе {activeGroup}.
                            </p>
                          </div>
                          <button
                            onClick={subscribeToGroupPush}
                            disabled={pushBusy}
                            className="shrink-0 rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-60"
                            style={{ backgroundColor: c.primaryBtnBg, color: c.primaryBtnText }}
                          >
                            {pushBusy ? 'Подключаем…' : pushSavedGroup === activeGroup ? 'Обновить подписку' : 'Включить'}
                          </button>
                        </div>
                        {pushFeedback && <p className="mt-2 text-[11px]" style={{ color: c.pine }}>{pushFeedback}</p>}
                      </div>
                    )}

                    {isTeacherMode && teacherSession && (
                      <div className="mt-3 rounded-lg border p-3" style={{ backgroundColor: c.surface, borderColor: c.border }}>
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-medium">Сообщить группе</div>
                            <p className="mt-0.5 text-[11px]" style={{ color: c.textSecondary }}>
                              Вы вошли как {teacherSession.teacher}. Отправка доступна только вашим парам в расписании.
                            </p>
                          </div>
                          <button onClick={handleTeacherLogout} className="shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium" style={{ borderColor: c.border, color: c.textSecondary }}>
                            Выйти
                          </button>
                        </div>
                        <div className="mt-3 space-y-2">
                          {activeLessons.flatMap((lesson) => (lesson.groups ?? []).map((group) => ({ group, pairNumber: lesson.pairNumber, title: lesson.title, timeSpan: lesson.timeSpan }))).map((item) => (
                            <div key={`${item.pairNumber}-${item.group}`} className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2" style={{ borderColor: c.border }}>
                              <div className="min-w-0">
                                <div className="text-xs font-medium">{item.group} · {formatPairTitle(item.pairNumber)}</div>
                                <div className="truncate text-[11px]" style={{ color: c.textSecondary }}>{item.timeSpan} · {item.title}</div>
                              </div>
                              <button onClick={() => openNoticeComposer(item.group, item.pairNumber)} className="shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-medium" style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}>
                                Написать
                              </button>
                            </div>
                          ))}
                          {activeLessons.every((lesson) => !lesson.groups?.length) && <p className="text-xs" style={{ color: c.textSecondary }}>В расписании на сегодня нет групп для отправки сообщений.</p>}
                        </div>
                      </div>
                    )}

                    {/* Live Clock & Status */}
                    <div className="mt-4 flex items-end justify-between gap-4">
                      <div>
                        <div
                          className="text-[28px] leading-none font-normal tracking-tight"
                          style={{ fontFamily: 'var(--font-display)' }}
                        >
                          {clockStr}
                        </div>
                        {isSimulated && (
                          <div className="mt-1 text-[11px] font-medium" style={{ color: c.pine }}>
                            Симуляция времени
                          </div>
                        )}
                      </div>
                      <div className="text-right">
                        <div
                          className="text-xs font-medium"
                          style={{
                            color:
                              liveStatus.kind === 'ACTIVE'
                                ? c.accent
                                : liveStatus.kind === 'BREAK' || liveStatus.kind === 'FUTURE_DAY'
                                  ? c.pine
                                  : c.text,
                          }}
                        >
                          {liveStatus.label}
                        </div>
                        <div className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                          {liveStatus.sublabel}
                        </div>
                      </div>
                    </div>

                    {(liveStatus.kind === 'ACTIVE' || liveStatus.kind === 'BREAK') && (
                      <div
                        className={`kgk-progress-track mt-3${theme === 'blue' ? ' kgk-progress-blue' : ''}`}
                        role="progressbar"
                        aria-label="Прогресс пары или перемены"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={liveStatus.progressPercent}
                        style={{ backgroundColor: c.border }}
                      >
                        <div
                          className={`kgk-progress-fill${liveStatus.kind === 'BREAK' ? ' is-break' : ''}`}
                          style={{ width: `${liveStatus.progressPercent}%` }}
                        />
                      </div>
                    )}

                    {/* Favorites strip */}
                    {activeFavorites.length > 0 && (
                      <div className="mt-3.5 flex items-center justify-between gap-2">
                        <div className="flex flex-1 items-center gap-1.5 overflow-x-auto pb-1">
                          <span className="shrink-0 text-xs" style={{ color: c.textSecondary }}>
                            Избранные:
                          </span>
                          {activeFavorites.map((fav) => {
                            const active = fav === currentEntity;
                            return (
                              <button
                                key={fav}
                                onClick={() =>
                                  isTeacherMode ? selectTeacherProfile(fav) : selectGroup(fav)
                                }
                                className="shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium"
                                style={{
                                  backgroundColor: active ? c.primaryBtnBg : c.surface,
                                  color: active ? c.primaryBtnText : c.text,
                                  borderColor: active ? c.primaryBtnBg : c.border,
                                }}
                              >
                                {fav}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          onClick={() => {
                            setPickerTab(userRole);
                            setShowGroupSheet(true);
                          }}
                          className="shrink-0 text-xs font-medium"
                          style={{ color: c.accent }}
                        >
                          Все {isTeacherMode ? allTeachers.length : allGroups.length} →
                        </button>
                      </div>
                    )}

                    <hr className="mt-3.5" style={{ borderColor: c.border }} />
                  </div>

                  {/* Day Index Strip */}
                  {rawSlots && rawSlots.length > 0 && (
                    <div>
                      <div className="flex gap-2.5 overflow-x-auto pb-1">
                        {rawSlots.map((s) => {
                          const isNow =
                            isToday && liveStatus.kind === 'ACTIVE' && liveStatus.activePairNumber === s.pairNumber;
                          const isBreakNow =
                            isToday &&
                            liveStatus.kind === 'BREAK' &&
                            liveStatus.isHalfBreak &&
                            liveStatus.activePairNumber === s.pairNumber;
                          const ruleColor = isNow
                            ? c.accent
                            : isBreakNow
                              ? c.pine
                              : s.isEmpty
                                ? c.border
                                : c.text;
                          return (
                            <div
                              key={s.pairNumber}
                              className="w-[106px] shrink-0"
                              style={{ opacity: s.isEmpty ? 0.5 : 1 }}
                            >
                              <div className="h-0.5 w-full" style={{ backgroundColor: ruleColor }} />
                              <div className="mt-2 flex items-center justify-between text-xs">
                                <span
                                  className="font-medium"
                                  style={{
                                    color: isNow ? c.accent : isBreakNow ? c.pine : c.textSecondary,
                                  }}
                                >
                                  {formatPairCode(s.pairNumber, s.label)}
                                </span>
                                <span style={{ color: c.textSecondary }}>
                                  {s.isEmpty ? 'окно' : s.timeSpan.split('–')[0]}
                                </span>
                              </div>
                              <div className="mt-1 truncate text-sm font-medium">
                                {s.isEmpty ? 'Свободно' : s.title}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <hr className="mt-3.5" style={{ borderColor: c.border }} />
                    </div>
                  )}

                  {/* Slots + Breaks */}
                  {visibleSlots.length === 0 ? (
                    <div
                      className="rounded-lg border p-6 text-center"
                      style={{ backgroundColor: c.surface, borderColor: c.border }}
                    >
                      <p className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                        Занятий нет
                      </p>
                      <p className="mt-1 text-sm" style={{ color: c.textSecondary }}>
                        {isTeacherMode
                          ? `У преподавателя ${activeTeacher ?? ''} на ${schedule.dateText || 'выбранный день'} пары не назначены.`
                          : `У группы ${activeGroup} на ${schedule.dateText || 'выбранный день'} пары не назначены.`}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {visibleSlots.map((slot, idx) => {
                        const prevSlot = idx > 0 ? visibleSlots[idx - 1] : null;
                        const gap = prevSlot ? computeBreakBetween(prevSlot.timeSpan, slot.timeSpan) : null;
                        const isBreakNow = gap ? isToday && effectiveNowMins >= gap[0] && effectiveNowMins < gap[1] : false;
                        const breakPct =
                          gap && isBreakNow
                            ? Math.max(0, Math.min(100, Math.round(((effectiveNowMins - gap[0]) * 100) / Math.max(1, gap[2]))))
                            : 0;
                        const campusTransition = computeCampusTransition(prevSlot, slot, gap?.[2] ?? null);

                        const span = parseSpanMinutes(slot.timeSpan);
                        const isNow =
                          isToday && liveStatus.kind === 'ACTIVE' && liveStatus.activePairNumber === slot.pairNumber;
                        const isHalfBreak =
                          isToday &&
                          liveStatus.kind === 'BREAK' &&
                          liveStatus.isHalfBreak &&
                          liveStatus.activePairNumber === slot.pairNumber;
                        const isPast = isToday && span !== null && effectiveNowMins >= span[1];
                        const isNext =
                          isToday &&
                          !isHalfBreak &&
                          (liveStatus.kind === 'BREAK' || liveStatus.kind === 'UPCOMING') &&
                          liveStatus.nextPairNumber === slot.pairNumber;

                        const innerBreak = getInnerBreak(slot.halves);
                        const fg = isNow ? c.accentActiveText : c.text;
                        const fgMuted = isNow ? 'rgba(247,246,242,0.78)' : c.textSecondary;
                        const slotNoteKey = `${notePrefix}_${slot.pairNumber}`;
                        const slotNote = notesMap[slotNoteKey] ?? '';
                        const slotDiff = scheduleDiff.byPair[slot.pairNumber];
                        const navHint = getRoomNavHint(slot, prevSlot, gap?.[2] ?? null);

                        return (
                          <React.Fragment key={slot.pairNumber}>
                            {gap && (
                              isBreakNow ? (
                                <div
                                  className="overflow-hidden rounded-lg border"
                                  style={{ backgroundColor: c.surface, borderColor: c.pine }}
                                >
                                  <div className="flex items-center justify-between px-3.5 py-2.5">
                                    <div className="flex items-center gap-2">
                                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.pine }} />
                                      <div>
                                        <div className="text-xs font-medium" style={{ color: c.pine }}>
                                          {gap[2] >= 25
                                            ? `Сейчас большая перемена · ${gap[2]} мин`
                                            : `Сейчас перемена · ${gap[2]} мин`}
                                        </div>
                                        <div className="text-xs" style={{ color: c.textSecondary }}>
                                          осталось {formatMinutesRemaining(gap[1] - effectiveNowMins)}
                                        </div>
                                        {campusTransition && (
                                          <div className="text-[11px] font-medium" style={{ color: c.accent }}>
                                            {campusTransition}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <span className="text-xs font-medium" style={{ color: c.pine }}>
                                      {formatMinutesToTime(gap[0])}–{formatMinutesToTime(gap[1])}
                                    </span>
                                  </div>
                                  <div className="h-0.5 w-full" style={{ backgroundColor: c.border }}>
                                    <div
                                      className="h-full transition-all duration-300"
                                      style={{ width: `${breakPct}%`, backgroundColor: c.pine }}
                                    />
                                  </div>
                                </div>
                              ) : gap[2] >= 25 || campusTransition ? (
                                <div
                                  className="flex items-center justify-between rounded-lg border border-dashed px-3.5 py-2.5"
                                  style={{ borderColor: c.dashedBorder }}
                                >
                                  <div>
                                    <span className="text-xs font-medium" style={{ color: c.pine }}>
                                      {gap[2] >= 25
                                        ? `Большая перемена · ${gap[2]} мин`
                                        : `Перемена · ${gap[2]} мин`}
                                    </span>
                                    {campusTransition && (
                                      <div className="text-[11px] font-medium" style={{ color: c.accent }}>
                                        {campusTransition}
                                      </div>
                                    )}
                                  </div>
                                  <span className="text-xs" style={{ color: c.textSecondary }}>
                                    {formatMinutesToTime(gap[0])}–{formatMinutesToTime(gap[1])}
                                  </span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2.5 px-1 py-0.5">
                                  <div className="h-px flex-1" style={{ backgroundColor: c.borderSubtle }} />
                                  <span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>
                                    Перемена {gap[2]} мин · {formatMinutesToTime(gap[0])}–{formatMinutesToTime(gap[1])}
                                  </span>
                                  <div className="h-px flex-1" style={{ backgroundColor: c.borderSubtle }} />
                                </div>
                              )
                            )}

                            {slot.isEmpty ? (
                              <div
                                className="rounded-lg border border-dashed p-4"
                                style={{ borderColor: c.dashedBorder }}
                              >
                                <div className="flex items-center justify-between text-xs" style={{ color: c.textSecondary }}>
                                  <span className="font-medium">{formatPairTitle(slot.pairNumber, slot.label)}</span>
                                  <span>{slot.timeSpan}</span>
                                </div>
                                <div className="mt-3 flex items-center gap-2 text-sm font-medium" style={{ color: c.textSecondary }}>
                                  <Coffee className="h-4 w-4" />
                                  <span>Окно · свободное время</span>
                                </div>
                                {slotDiff && (
                                  <div className="mt-2 text-xs font-medium" style={{ color: c.accent }}>
                                    {slotDiff.badges.join(' · ')} · {slotDiff.summary}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div
                                className="overflow-hidden rounded-lg border transition-all"
                                style={{
                                  backgroundColor: isNow ? c.accentActiveBg : c.surface,
                                  borderColor: isNow
                                    ? c.accentActiveBg
                                    : isHalfBreak
                                      ? c.pine
                                      : isNext
                                        ? c.pine
                                        : c.border,
                                  opacity: isPast && !isNow && !isHalfBreak ? 0.58 : 1,
                                  color: fg,
                                }}
                              >
                                <div className="p-4.5">
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-baseline gap-2">
                                      <span
                                        className="text-[22px] font-medium leading-none"
                                        style={{
                                          fontFamily: 'var(--font-display)',
                                          color: isNow ? fg : isHalfBreak || isNext ? c.pine : c.textSecondary,
                                        }}
                                      >
                                        {formatPairCode(slot.pairNumber, slot.label)}
                                      </span>
                                      {isHalfBreak && (
                                        <span className="text-xs font-medium" style={{ color: c.pine }}>
                                          Перемена {liveStatus.breakTotalMinutes} мин ·{' '}
                                          {liveStatus.sublabel.split('· ')[1] ?? liveStatus.sublabel}
                                        </span>
                                      )}
                                      {isNow && !isHalfBreak && (
                                        <span className="text-xs font-medium" style={{ color: fg }}>
                                          Идёт сейчас · {liveStatus.sublabel.split('· ').slice(-1)[0]}
                                        </span>
                                      )}
                                      {isNext && !isNow && !isHalfBreak && (
                                        <span className="text-xs font-medium" style={{ color: c.pine }}>
                                          Следующая пара
                                        </span>
                                      )}
                                      {isPast && !isNow && !isHalfBreak && (
                                        <span className="text-xs" style={{ color: c.textSecondary }}>
                                          Завершена
                                        </span>
                                      )}
                                    </div>

                                    <div className="text-right">
                                      <div className="text-[15px] font-medium" style={{ color: fg }}>
                                        {slot.timeSpan}
                                      </div>
                                      {slot.halves.length > 1 && (
                                        <div className="text-xs" style={{ color: fgMuted }}>
                                          {slot.halves[0]} · {slot.halves[1]}
                                          {innerBreak ? ` · перем. ${innerBreak[2]} мин` : ''}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <h2
                                    className="mt-3 text-[19px] font-medium leading-snug"
                                    style={{ fontFamily: 'var(--font-display)', color: fg }}
                                  >
                                    {slot.title}
                                  </h2>

                                  {(isNow || isHalfBreak) && (
                                    <div
                                      className={`kgk-progress-track kgk-progress-card mt-3${theme === 'blue' ? ' kgk-progress-blue' : ''}`}
                                      role="progressbar"
                                      aria-label="Прогресс текущей пары"
                                      aria-valuemin={0}
                                      aria-valuemax={100}
                                      aria-valuenow={liveStatus.progressPercent}
                                      style={{ backgroundColor: isNow ? 'rgba(255,255,255,0.2)' : c.border }}
                                    >
                                      <div
                                        className={`kgk-progress-fill${isHalfBreak ? ' is-break' : ''}`}
                                        style={{ width: `${liveStatus.progressPercent}%` }}
                                      />
                                    </div>
                                  )}

                                  {slotDiff && (
                                    <div
                                      className="mt-2 rounded-md border px-2.5 py-1.5 text-xs"
                                      style={{
                                        backgroundColor: isNow ? 'rgba(255,255,255,0.12)' : c.surfaceMuted,
                                        borderColor: isNow ? 'rgba(255,255,255,0.3)' : c.accent,
                                        color: isNow ? fg : c.text,
                                      }}
                                    >
                                      <span className="font-medium" style={{ color: isNow ? fg : c.accent }}>
                                        {slotDiff.badges.join(' · ')}
                                      </span>
                                      <span className="mx-1.5 opacity-60">·</span>
                                      <span style={{ color: isNow ? fg : c.textSoft }}>{slotDiff.summary}</span>
                                    </div>
                                  )}

                                  {slot.details.length > 0 && (
                                    <p className="mt-1 text-sm" style={{ color: fgMuted }}>
                                      {slot.details.join(' · ')}
                                    </p>
                                  )}

                                  {isTeacherMode && slot.groups && slot.groups.length > 0 ? (
                                    <div className="mt-2.5 flex flex-wrap gap-2">
                                      {slot.groups.map((grp) => (
                                        <button
                                          key={grp}
                                          onClick={() => openGroupFromTeacher(grp)}
                                          className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium"
                                          style={{
                                            backgroundColor: isNow ? 'rgba(255,255,255,0.14)' : c.bg,
                                            borderColor: isNow ? 'rgba(255,255,255,0.35)' : c.border,
                                            color: fg,
                                          }}
                                        >
                                          <span>{grp}</span>
                                          <ArrowUpRight className="h-3 w-3 opacity-75" />
                                        </button>
                                      ))}
                                    </div>
                                  ) : (
                                    slot.teachers.length > 0 && (
                                      <div className="mt-2.5 flex flex-wrap gap-3">
                                        {slot.teachers.map((teacher) => (
                                          <button
                                            key={teacher}
                                            onClick={() => openTeacherInDir(teacher)}
                                            className="inline-flex items-center gap-1 text-sm hover:underline"
                                            style={{ color: isNow ? fg : c.textSoft }}
                                          >
                                            <span>{teacher}</span>
                                            <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
                                          </button>
                                        ))}
                                      </div>
                                    )
                                  )}

                                  {slotNote && (
                                    <button
                                      onClick={() =>
                                        setEditingNote({
                                          key: slotNoteKey,
                                          title: `${formatPairTitle(slot.pairNumber, slot.label)} · ${slot.title}`,
                                          text: slotNote,
                                        })
                                      }
                                      className="mt-2.5 block w-full rounded-md px-2.5 py-1.5 text-left text-xs"
                                      style={{
                                        backgroundColor: isNow ? 'rgba(255,255,255,0.14)' : c.surfaceMuted,
                                        color: fg,
                                      }}
                                    >
                                      Заметка: {slotNote}
                                    </button>
                                  )}

                                  <div
                                    className="mt-3.5 flex items-center justify-between border-t pt-2.5 text-xs"
                                    style={{ borderColor: isNow ? 'rgba(255,255,255,0.18)' : c.borderSubtle }}
                                  >
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      {slot.rawRoom ? (
                                        <button
                                          onClick={() => openRoomInDir(slot.rawRoom)}
                                          className="inline-flex items-center gap-1 font-medium hover:underline"
                                          style={{ color: fg }}
                                        >
                                          <MapPin className="h-3 w-3 opacity-70" />
                                          <span>{slot.room || slot.rawRoom}</span>
                                        </button>
                                      ) : null}
                                      {navHint?.building && (
                                        <span
                                          className="font-medium"
                                          style={{
                                            color: isNow
                                              ? fg
                                              : navHint.building.includes('1')
                                                ? c.pine
                                                : c.accent,
                                          }}
                                        >
                                          {navHint.building}
                                        </span>
                                      )}
                                      {navHint?.zoneLabel && (
                                        <span className="text-[11px]" style={{ color: fgMuted }}>
                                          · {navHint.zoneLabel}
                                        </span>
                                      )}
                                    </div>

                                    <button
                                      onClick={() =>
                                        setEditingNote({
                                          key: slotNoteKey,
                                          title: `${formatPairTitle(slot.pairNumber, slot.label)} · ${slot.title}`,
                                          text: slotNote,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
                                      style={{ color: fgMuted }}
                                    >
                                      <Pencil className="h-3 w-3" />
                                      <span>{slotNote ? 'Изм.' : 'Заметка'}</span>
                                    </button>
                                  </div>
                                </div>

                                {(isNow || isHalfBreak) && (
                                  <div
                                    className="h-0.5 w-full"
                                    style={{ backgroundColor: isNow ? 'rgba(0,0,0,0.18)' : c.border }}
                                  >
                                    <div
                                      className="h-full transition-all duration-300"
                                      style={{
                                        width: `${liveStatus.progressPercent}%`,
                                        backgroundColor: isNow ? fg : c.pine,
                                      }}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'GROUPS' && (
            <div className="space-y-3">
              <div>
                <p className="text-xs" style={{ color: c.textSecondary }}>
                  Все группы · {allGroups.length}
                </p>
                <h1 className="mt-1 text-[28px] font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Учебные группы
                </h1>
                <div className="relative mt-3.5">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                    style={{ color: c.textSecondary }}
                  />
                  <input
                    value={groupQuery}
                    onChange={(e) => setGroupQuery(e.target.value)}
                    maxLength={80}
                    placeholder="Найти группу, например 1ТОР-25…"
                    className="w-full rounded-lg border py-2.5 pl-9 pr-3 text-base outline-none sm:text-sm"
                    style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }}
                  />
                </div>
                {courses.length > 0 && (
                  <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
                    <button
                      onClick={() => setCourseFilter(null)}
                      className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: courseFilter === null ? c.primaryBtnBg : c.surface,
                        color: courseFilter === null ? c.primaryBtnText : c.text,
                        borderColor: courseFilter === null ? c.primaryBtnBg : c.border,
                      }}
                    >
                      Все
                    </button>
                    {courses.map((crs) => (
                      <button
                        key={crs}
                        onClick={() => setCourseFilter(crs)}
                        className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium"
                        style={{
                          backgroundColor: courseFilter === crs ? c.primaryBtnBg : c.surface,
                          color: courseFilter === crs ? c.primaryBtnText : c.text,
                          borderColor: courseFilter === crs ? c.primaryBtnBg : c.border,
                        }}
                      >
                        {crs} курс
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                {filteredGroups.map((g) => {
                  const slots = schedule?.groups[g] ?? [];
                  const active = slots.filter((s) => !s.isEmpty);
                  const isCur = g === activeGroup;
                  const isFav = favoriteGroups.includes(g);
                  const crs = getCourseNumber(g, schedule?.dateIso ?? null);
                  return (
                    <div
                      key={g}
                      onClick={() => {
                        selectGroup(g);
                        setActiveTab('SCHEDULE');
                      }}
                      className="cursor-pointer rounded-lg border p-4 transition-colors"
                      style={{
                        backgroundColor: c.surface,
                        borderColor: isCur ? c.accent : c.border,
                      }}
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                              {g}
                            </span>
                            {isCur && (
                              <span className="text-[11px] font-medium" style={{ color: c.accent }}>
                                Выбрана
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                            {crs ? `${crs} курс · ` : ''}
                            {active.length} занятий
                          </div>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(g);
                          }}
                          className="rounded-md p-1.5"
                        >
                          <Star
                            className="h-4 w-4"
                            style={{ color: isFav ? c.accent : c.textSecondary }}
                            fill={isFav ? c.accent : 'none'}
                          />
                        </button>
                      </div>
                      {active.length > 0 && (
                        <div className="mt-3 space-y-1 border-t pt-2.5" style={{ borderColor: c.borderSubtle }}>
                          {active.slice(0, 3).map((lesson) => (
                            <div key={lesson.pairNumber} className="flex items-center gap-2 text-xs">
                              <span className="w-6 shrink-0 font-medium" style={{ color: c.textSecondary }}>
                                {formatPairCode(lesson.pairNumber, lesson.label)}
                              </span>
                              <span className="flex-1 truncate">{lesson.title}</span>
                              {lesson.room && (
                                <span className="shrink-0" style={{ color: c.textSecondary }}>
                                  {lesson.room}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'DIRECTORY' && (
            <div className="space-y-3">
              <div>
                <p className="text-xs" style={{ color: c.textSecondary }}>
                  Преподаватели и аудитории
                </p>
                <h1 className="mt-1 text-[28px] font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Поиск по колледжу
                </h1>
                <div className="relative mt-3.5">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                    style={{ color: c.textSecondary }}
                  />
                  <input
                    value={dirQuery}
                    onChange={(e) => {
                      setDirQuery(e.target.value);
                      setSelectedDirEntry(null);
                    }}
                    maxLength={80}
                    placeholder="Фамилия преподавателя, аудитория 63…"
                    className="w-full rounded-lg border py-2.5 pl-9 pr-3 text-base outline-none sm:text-sm"
                    style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }}
                  />
                </div>
                <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
                  {(
                    [
                      ['ALL', 'Все'],
                      ['FREE_ROOMS', 'Свободные кабинеты'],
                      ['TEACHERS', 'Преподаватели'],
                      ['ROOMS', 'Аудитории'],
                      ['BUILDING_1', 'Корпус 1'],
                      ['BUILDING_2', 'Корпус 2'],
                    ] as Array<[DirFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setDirFilter(key)}
                      className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: dirFilter === key ? c.primaryBtnBg : c.surface,
                        color: dirFilter === key ? c.primaryBtnText : c.text,
                        borderColor: dirFilter === key ? c.primaryBtnBg : c.border,
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Campus & Room Navigator Overview */}
              {dirFilter !== 'FREE_ROOMS' && dirFilter !== 'TEACHERS' && !dirQuery.trim() && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => setDirFilter(dirFilter === 'BUILDING_1' ? 'ALL' : 'BUILDING_1')}
                    className="rounded-lg border p-3 text-left transition-colors"
                    style={{
                      backgroundColor: c.surface,
                      borderColor: dirFilter === 'BUILDING_1' ? c.pine : c.border,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium" style={{ color: c.pine }}>
                        Корпус 1
                      </span>
                      <Building2 className="h-3.5 w-3.5" style={{ color: c.pine }} />
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: c.textSecondary }}>
                      Главный корпус · ауд. 50+
                    </div>
                    <div className="mt-1 text-xs font-medium" style={{ color: c.text }}>
                      {campusStats.k1} аудиторий
                    </div>
                  </button>
                  <button
                    onClick={() => setDirFilter(dirFilter === 'BUILDING_2' ? 'ALL' : 'BUILDING_2')}
                    className="rounded-lg border p-3 text-left transition-colors"
                    style={{
                      backgroundColor: c.surface,
                      borderColor: dirFilter === 'BUILDING_2' ? c.accent : c.border,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium" style={{ color: c.accent }}>
                        Корпус 2
                      </span>
                      <Building2 className="h-3.5 w-3.5" style={{ color: c.accent }} />
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: c.textSecondary }}>
                      Ауд. 1–49 · мастерские · столовая
                    </div>
                    <div className="mt-1 text-xs font-medium" style={{ color: c.text }}>
                      {campusStats.k2} помещений
                    </div>
                  </button>
                </div>
              )}

              {dirFilter === 'FREE_ROOMS' ? (
                <div className="space-y-3">
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {(schedule?.bells ?? []).map((b) => (
                      <button
                        key={b.pairNumber}
                        onClick={() => setSelectedFreePair(b.pairNumber)}
                        className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium"
                        style={{
                          backgroundColor: selectedFreePair === b.pairNumber ? c.primaryBtnBg : c.surface,
                          color: selectedFreePair === b.pairNumber ? c.primaryBtnText : c.text,
                          borderColor: selectedFreePair === b.pairNumber ? c.primaryBtnBg : c.border,
                        }}
                      >
                        {formatPairTitle(b.pairNumber, b.label)}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-sm font-medium">
                    <span style={{ color: c.pine }}>
                      Свободно на {formatPairTitle(selectedFreePair)}
                    </span>
                    <span className="text-xs" style={{ color: c.textSecondary }}>
                      {freeRooms.length}
                    </span>
                  </div>

                  {freeRooms.length === 0 ? (
                    <div
                      className="rounded-lg border p-5 text-center text-sm"
                      style={{ backgroundColor: c.surface, borderColor: c.border, color: c.textSecondary }}
                    >
                      Свободных аудиторий на эту пару не найдено
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {freeRooms.map((fr) => (
                        <button
                          key={fr.room}
                          onClick={() => openRoomInDir(fr.room)}
                          className="flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left"
                          style={{ backgroundColor: c.surface, borderColor: c.border }}
                        >
                          <span className="text-sm font-medium">{fr.room}</span>
                          {fr.building && (
                            <span
                              className="text-xs font-medium"
                              style={{ color: fr.building.includes('1') ? c.pine : c.accent }}
                            >
                              {fr.building}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {selectedDirEntry && (
                    <div
                      className="rounded-lg border p-4"
                      style={{ backgroundColor: c.surface, borderColor: c.accent }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-medium" style={{ color: c.accent }}>
                            {selectedDirEntry.isTeacher ? 'Преподаватель' : 'Аудитория'}
                          </div>
                          <h2 className="mt-0.5 text-xl font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                            {selectedDirEntry.name}
                          </h2>
                        </div>
                        <button
                          onClick={() => setSelectedDirEntry(null)}
                          className="rounded-md border p-1.5"
                          style={{ borderColor: c.border }}
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-3 divide-y border-t" style={{ borderColor: c.border }}>
                        {(schedule?.bells ?? []).map((bell) => {
                          const matches = selectedDirEntry.slots.filter((s) => s.pairNumber === bell.pairNumber);
                          return (
                            <div key={bell.pairNumber} className="flex gap-3 py-2.5 text-sm">
                              <div className="w-14 shrink-0">
                                <div className="font-medium" style={{ color: c.textSecondary }}>
                                  {formatPairCode(bell.pairNumber, bell.label)}
                                </div>
                                <div className="text-xs" style={{ color: c.textSecondary }}>
                                  {bell.timeSpan.split('–')[0]}
                                </div>
                              </div>
                              {matches.length === 0 ? (
                                <span className="opacity-60" style={{ color: c.textSecondary }}>
                                  Свободно
                                </span>
                              ) : (
                                <div className="flex-1 space-y-1.5">
                                  {matches.map((m, i) => (
                                    <div key={`${m.group}-${i}`} className="flex items-start justify-between gap-2">
                                      <div>
                                        <div className="font-medium">{m.title}</div>
                                        <div className="text-xs" style={{ color: c.textSecondary }}>
                                          {selectedDirEntry.isTeacher
                                            ? [m.room, m.building].filter(Boolean).join(' · ')
                                            : [m.building, ...m.teachers].filter(Boolean).join(' · ')}
                                        </div>
                                      </div>
                                      <button
                                        onClick={() => openGroupFromTeacher(m.group)}
                                        className="shrink-0 rounded-md border px-2 py-0.5 text-xs font-medium"
                                        style={{ backgroundColor: c.bg, borderColor: c.border }}
                                      >
                                        {m.group} →
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {filteredTeachers.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm font-medium">
                        <span>Преподаватели</span>
                        <span className="text-xs" style={{ color: c.textSecondary }}>
                          {filteredTeachers.length}
                        </span>
                      </div>
                      {filteredTeachers.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setSelectedDirEntry(t)}
                          className="flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left"
                          style={{
                            backgroundColor: c.surface,
                            borderColor: selectedDirEntry?.id === t.id ? c.accent : c.border,
                          }}
                        >
                          <div>
                            <div className="text-sm font-medium">{t.name}</div>
                            <div className="text-xs" style={{ color: c.textSecondary }}>
                              Пары:{' '}
                              {[...new Set(t.slots.map((s) => formatPairCode(s.pairNumber, s.label)))].join(', ')}
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4" style={{ color: c.textSecondary }} />
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredRooms.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center justify-between text-sm font-medium">
                        <span>Аудитории и корпуса</span>
                        <span className="text-xs" style={{ color: c.textSecondary }}>
                          {filteredRooms.length}
                        </span>
                      </div>
                      {filteredRooms.map((r) => (
                        <button
                          key={r.id}
                          onClick={() => setSelectedDirEntry(r)}
                          className="flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left"
                          style={{
                            backgroundColor: c.surface,
                            borderColor: selectedDirEntry?.id === r.id ? c.accent : c.border,
                          }}
                        >
                          <div>
                            <div className="text-sm font-medium">{r.name}</div>
                            <div className="text-xs" style={{ color: c.textSecondary }}>
                              Занято:{' '}
                              {[...new Set(r.slots.map((s) => formatPairCode(s.pairNumber, s.label)))].join(', ')}
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4" style={{ color: c.textSecondary }} />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'BELLS' && (
            <div className="space-y-3">
              <div>
                <p className="text-xs" style={{ color: c.textSecondary }}>
                  Звонки
                </p>
                <h1 className="mt-1 text-[28px] font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Расписание звонков
                </h1>
                <p className="mt-1 text-sm" style={{ color: c.textSecondary }}>
                  Актуальная сетка с kumgk.ru · с учётом всех перемен
                </p>
                <hr className="mt-3.5" style={{ borderColor: c.border }} />
              </div>

              {(schedule?.bells ?? []).map((bell, idx, arr) => {
                const span = parseSpanMinutes(bell.timeSpan);
                const active = span ? effectiveNowMins >= span[0] && effectiveNowMins < span[1] : false;
                const innerBreak = getInnerBreak(bell.halves);
                const isInnerBreakNow =
                  innerBreak !== null && effectiveNowMins >= innerBreak[0] && effectiveNowMins < innerBreak[1];
                const nextBell = arr[idx + 1];
                const gap = nextBell ? computeBreakBetween(bell.timeSpan, nextBell.timeSpan) : null;
                const isGapNow = gap !== null && effectiveNowMins >= gap[0] && effectiveNowMins < gap[1];

                return (
                  <React.Fragment key={`${bell.pairNumber}-${idx}`}>
                    <div
                      className="rounded-lg border p-4"
                      style={{
                        backgroundColor: c.surface,
                        borderColor: isInnerBreakNow ? c.pine : active ? c.accent : c.border,
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <span
                            className="text-2xl font-medium"
                            style={{
                              fontFamily: 'var(--font-display)',
                              color: isInnerBreakNow ? c.pine : active ? c.accent : c.textSecondary,
                            }}
                          >
                            {formatPairCode(bell.pairNumber, bell.label)}
                          </span>
                          <div>
                            <div className="text-[15px] font-medium">
                              {bell.pairNumber === 0 ? 'Классный час' : `${bell.pairNumber} учебная пара`}
                            </div>
                            {isInnerBreakNow && innerBreak && (
                              <div className="text-[11px] font-medium" style={{ color: c.pine }}>
                                Перемена {innerBreak[2]} мин · осталось{' '}
                                {formatMinutesRemaining(innerBreak[1] - effectiveNowMins)}
                              </div>
                            )}
                            {!isInnerBreakNow && active && (
                              <div className="text-[11px] font-medium" style={{ color: c.accent }}>
                                Идёт сейчас
                              </div>
                            )}
                          </div>
                        </div>
                        <span
                          className="text-[19px] font-medium"
                          style={{
                            fontFamily: 'var(--font-display)',
                            color: isInnerBreakNow ? c.pine : active ? c.accent : c.text,
                          }}
                        >
                          {bell.timeSpan}
                        </span>
                      </div>

                      {bell.halves.length > 0 && (
                        <div
                          className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5 text-xs"
                          style={{ borderColor: c.borderSubtle, color: c.textSecondary }}
                        >
                          {bell.halves.length >= 2 && innerBreak ? (
                            <>
                              <span>1 пол. {bell.halves[0]}</span>
                              <span
                                className="font-medium"
                                style={{ color: isInnerBreakNow ? c.pine : c.textSecondary }}
                              >
                                · перемена {innerBreak[2]} мин ·
                              </span>
                              <span>2 пол. {bell.halves[1]}</span>
                            </>
                          ) : (
                            bell.halves.map((h, hIdx) => (
                              <span key={hIdx}>{bell.halves.length === 1 ? h : `${hIdx + 1} пол. ${h}`}</span>
                            ))
                          )}
                        </div>
                      )}
                    </div>

                    {gap && (
                      <div
                        className="flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs"
                        style={{
                          backgroundColor: isGapNow ? c.surface : 'transparent',
                          borderStyle: isGapNow ? 'solid' : 'dashed',
                          borderColor: isGapNow ? c.pine : c.dashedBorder,
                        }}
                      >
                        <span className="font-medium" style={{ color: isGapNow || gap[2] >= 25 ? c.pine : c.textSecondary }}>
                          {isGapNow
                            ? `Сейчас перемена · ${gap[2]} мин (осталось ${formatMinutesRemaining(gap[1] - effectiveNowMins)})`
                            : gap[2] >= 25
                              ? `Большая перемена · обед (${gap[2]} мин)`
                              : `Перемена · ${gap[2]} мин`}
                        </span>
                        <span style={{ color: isGapNow ? c.pine : c.textSecondary }}>
                          {formatMinutesToTime(gap[0])}–{formatMinutesToTime(gap[1])}
                        </span>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}

          {isDevPreview && activeTab === 'CODE' && (
            <div className="space-y-4">
              <div className="rounded-lg border p-4" style={{ backgroundColor: c.surface, borderColor: c.border }}>
                <h1 className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Обновлённые исходники Android (Kotlin)
                </h1>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: c.textSecondary }}>
                  Скачайте готовый <strong>project.zip</strong> кнопкой вверху и замените им файл в репозитории{' '}
                  <code>kromp3883/kumgk</code> — GitHub Actions автоматически соберёт новый APK.
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(
                    [
                      'Parser.kt',
                      'Screens.kt',
                      'MainActivity.kt',
                      'ScheduleWidgetProvider.kt',
                      'ScheduleCheckJobService.kt',
                      'Theme.kt',
                    ] as const
                  ).map((name) => (
                    <button
                      key={name}
                      onClick={() => setActiveKtFile(name)}
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: activeKtFile === name ? c.primaryBtnBg : c.bg,
                        color: activeKtFile === name ? c.primaryBtnText : c.text,
                        borderColor: c.border,
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border" style={{ backgroundColor: c.surface, borderColor: c.border }}>
                <div
                  className="flex items-center justify-between border-b px-4 py-2.5"
                  style={{ borderColor: c.border }}
                >
                  <span className="text-xs font-medium">{activeKtFile}</span>
                  <button
                    onClick={() => copyText(activeKtFile, androidFiles[activeKtFile] ?? '')}
                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium"
                    style={{ borderColor: c.border }}
                  >
                    {copiedKey === activeKtFile ? (
                      <>
                        <Check className="h-3.5 w-3.5" style={{ color: c.pine }} />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Копировать файл
                      </>
                    )}
                  </button>
                </div>
                <pre className="max-h-[480px] overflow-auto p-4 text-[11px] leading-relaxed">
                  <code>{androidFiles[activeKtFile] ?? 'Загрузка файла…'}</code>
                </pre>
              </div>
            </div>
          )}
        </main>

        {/* Bottom Navigation */}
        <nav
          className="fixed bottom-0 left-0 right-0 z-20 border-t backdrop-blur-md"
          style={{
            backgroundColor: bgImage
              ? isDark
                ? 'rgba(23, 23, 22, 0.82)'
                : 'rgba(247, 246, 242, 0.84)'
              : c.bg,
            borderColor: c.border,
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          <div className="mx-auto flex max-w-xl justify-around px-2 py-1.5">
            {(
              [
                ['SCHEDULE', 'Главная', Calendar],
                ['GROUPS', 'Группы', Users],
                ['DIRECTORY', 'Поиск', Search],
                ['BELLS', 'Звонки', Clock],
              ] as const
            ).map(([tab, label, Icon]) => {
              const selected = activeTab === tab;
              const tint = selected ? c.accent : c.textSecondary;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5"
                >
                  <Icon className="h-5 w-5" style={{ color: tint }} />
                  <span className="text-[11px] font-medium" style={{ color: tint }}>
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {showTeacherLogin && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setShowTeacherLogin(false)}>
          <div className="w-full max-w-md rounded-t-2xl border p-5 sm:rounded-2xl" style={{ backgroundColor: c.bg, borderColor: c.border }} onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>Вход преподавателя</h2>
                <p className="mt-1 text-xs" style={{ color: c.textSecondary }}>Выберите своё ФИО и введите личный код доступа.</p>
              </div>
              <button onClick={() => setShowTeacherLogin(false)} className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ backgroundColor: c.surface }} aria-label="Закрыть"><X className="h-4 w-4" /></button>
            </div>
            <label className="mt-4 block text-xs font-medium" htmlFor="teacher-account-select">Преподаватель</label>
            <select id="teacher-account-select" value={teacherLoginName} onChange={(event) => setTeacherLoginName(event.target.value)} className="mt-1.5 w-full rounded-lg border px-3 py-3 text-sm outline-none" style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }}>
              {TEACHER_ACCOUNTS.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <label className="mt-3 block text-xs font-medium" htmlFor="teacher-personal-code">Персональный код</label>
            <input id="teacher-personal-code" type="password" autoComplete="current-password" value={teacherCode} onChange={(event) => setTeacherCode(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void handleTeacherLogin(); }} maxLength={64} placeholder="Введите свой код" className="mt-1.5 w-full rounded-lg border px-3 py-3 text-sm outline-none" style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }} />
            {teacherLoginError && <p className="mt-2 text-xs" style={{ color: c.accent }}>{teacherLoginError}</p>}
            <button onClick={() => void handleTeacherLogin()} disabled={teacherLoginBusy || teacherCode.trim().length < 8} className="mt-4 w-full rounded-lg px-4 py-3 text-sm font-medium disabled:opacity-60" style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}>
              {teacherLoginBusy ? 'Проверяем код…' : 'Войти в кабинет'}
            </button>
          </div>
        </div>
      )}

      {noticeTarget && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setNoticeTarget(null)}>
          <div className="w-full max-w-md rounded-t-2xl border p-5 sm:rounded-2xl" style={{ backgroundColor: c.bg, borderColor: c.border }} onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>Сообщение группе {noticeTarget.group}</h2>
                <p className="mt-1 text-xs" style={{ color: c.textSecondary }}>Пара {formatPairTitle(noticeTarget.pairNumber)} · отправка проверяется по расписанию.</p>
              </div>
              <button onClick={() => setNoticeTarget(null)} className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ backgroundColor: c.surface }} aria-label="Закрыть"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {[['Сегодня пары не будет', 'Сегодня пары не будет.'], ['Занятие переносится', 'Занятие переносится. О новой дате сообщу дополнительно.'], ['Начнём позже', 'Занятие начнётся позже. Пожалуйста, ожидайте уточнения.']].map(([label, value]) => (
                <button key={label} onClick={() => setNoticeText(value)} className="rounded-lg border px-2.5 py-1.5 text-[11px] font-medium" style={{ backgroundColor: noticeText === value ? c.accentActiveBg : c.surface, color: noticeText === value ? c.accentActiveText : c.text, borderColor: c.border }}>{label}</button>
              ))}
            </div>
            <textarea value={noticeText} onChange={(event) => setNoticeText(event.target.value)} maxLength={280} rows={4} placeholder="Напишите сообщение группе…" className="mt-3 w-full resize-none rounded-lg border px-3 py-2.5 text-sm outline-none" style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }} />
            <div className="mt-1 text-right text-[11px]" style={{ color: c.textSecondary }}>{noticeText.length}/280</div>
            {noticeFeedback && <p className="mt-2 text-xs" style={{ color: c.pine }}>{noticeFeedback}</p>}
            <button onClick={() => void sendTeacherNotice()} disabled={noticeSending || noticeText.trim().length < 3} className="mt-3 w-full rounded-lg px-4 py-3 text-sm font-medium disabled:opacity-60" style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}>
              {noticeSending ? 'Отправляем…' : 'Отправить уведомление'}
            </button>
            <p className="mt-2 text-[11px]" style={{ color: c.textSecondary }}>Получат только устройства, подписанные на уведомления этой группы.</p>
          </div>
        </div>
      )}

      {/* Unified Student/Teacher Picker Modal */}
      {showGroupSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center">
          <div
            className="flex max-h-[84vh] w-full max-w-lg flex-col rounded-t-2xl border sm:rounded-2xl"
            style={{ backgroundColor: c.bg, borderColor: c.border }}
          >
            <div className="flex items-center justify-between px-5 pb-3 pt-4">
              <div>
                <h2 className="text-lg font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  {pickerTab === 'TEACHER' ? 'Выбор преподавателя' : 'Выбор учебной группы'}
                </h2>
                <p className="text-xs" style={{ color: c.textSecondary }}>
                  {pickerTab === 'TEACHER'
                    ? `${allTeachers.length} преподавателей в расписании`
                    : `${allGroups.length} групп в расписании`}
                </p>
              </div>
              <button
                onClick={() => setShowGroupSheet(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg"
                style={{ backgroundColor: c.surface }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 border-b px-5 pb-3" style={{ borderColor: c.border }}>
              {/* Role Tabs */}
              <div
                className="grid grid-cols-2 overflow-hidden rounded-lg border"
                style={{ backgroundColor: c.surface, borderColor: c.border }}
              >
                <button
                  onClick={() => {
                    setPickerTab('STUDENT');
                    setSheetQuery('');
                  }}
                  className="py-2 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: pickerTab === 'STUDENT' ? c.primaryBtnBg : 'transparent',
                    color: pickerTab === 'STUDENT' ? c.primaryBtnText : c.textSecondary,
                  }}
                >
                  Студент · группы
                </button>
                <button
                  onClick={() => {
                    if (!teacherSession) {
                      setTeacherLoginError('');
                      setShowTeacherLogin(true);
                      return;
                    }
                    setPickerTab('TEACHER');
                    setSheetQuery('');
                    setSelectedTeacher(teacherSession.teacher);
                  }}
                  className="py-2 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: pickerTab === 'TEACHER' && teacherSession ? c.accentActiveBg : 'transparent',
                    color: pickerTab === 'TEACHER' && teacherSession ? c.accentActiveText : c.textSecondary,
                  }}
                >
                  {teacherSession ? 'Моё расписание' : 'Вход преподавателя'}
                </button>
              </div>

              <input
                value={sheetQuery}
                onChange={(e) => setSheetQuery(e.target.value)}
                maxLength={80}
                placeholder={
                  pickerTab === 'TEACHER'
                    ? 'Например, Иванова или Петров…'
                    : 'Например, 1ТОР-25 или 2ОИС…'
                }
                className="w-full rounded-lg border px-3 py-2 text-base outline-none sm:text-sm"
                style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }}
              />

              {pickerTab === 'STUDENT' && courses.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    onClick={() => setSheetCourse(null)}
                    className="shrink-0 rounded-lg border px-3 py-1 text-xs font-medium"
                    style={{
                      backgroundColor: sheetCourse === null ? c.primaryBtnBg : c.surface,
                      color: sheetCourse === null ? c.primaryBtnText : c.text,
                      borderColor: c.border,
                    }}
                  >
                    Все
                  </button>
                  {courses.map((crs) => (
                    <button
                      key={crs}
                      onClick={() => setSheetCourse(crs)}
                      className="shrink-0 rounded-lg border px-3 py-1 text-xs font-medium"
                      style={{
                        backgroundColor: sheetCourse === crs ? c.primaryBtnBg : c.surface,
                        color: sheetCourse === crs ? c.primaryBtnText : c.text,
                        borderColor: c.border,
                      }}
                    >
                      {crs} курс
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto px-5 py-3">
              {pickerTab === 'TEACHER' ? (
                filteredSheetTeachers.filter((t) => teacherSession && t.name === teacherSession.teacher).map((t) => {
                  const isSel = isTeacherMode && t.name === activeTeacher;
                  const isFav = favoriteTeachers.includes(t.name);
                  const pairCodes = [...new Set(t.slots.map((s) => formatPairCode(s.pairNumber, s.label)))];
                  const grpCount = new Set(t.slots.map((s) => s.group)).size;
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        selectTeacherProfile(t.name);
                        setShowGroupSheet(false);
                      }}
                      className="flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5"
                      style={{
                        backgroundColor: c.surface,
                        borderColor: isSel ? c.accent : c.border,
                      }}
                    >
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-medium">
                          <span>{t.name}</span>
                          {isSel && <Check className="h-4 w-4" style={{ color: c.accent }} />}
                        </div>
                        <div className="text-xs" style={{ color: c.textSecondary }}>
                          Пары: {pairCodes.join(', ')} · {grpCount} групп
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavoriteTeacher(t.name);
                        }}
                        className="p-1.5"
                      >
                        <Star
                          className="h-4 w-4"
                          style={{ color: isFav ? c.accent : c.textSecondary }}
                          fill={isFav ? c.accent : 'none'}
                        />
                      </button>
                    </div>
                  );
                })
              ) : (
                filteredSheetGroups.map((g) => {
                  const activeCount = schedule?.groups[g]?.filter((s) => !s.isEmpty).length ?? 0;
                  const isSel = !isTeacherMode && g === activeGroup;
                  const isFav = favoriteGroups.includes(g);
                  const crs = getCourseNumber(g, schedule?.dateIso ?? null);
                  return (
                    <div
                      key={g}
                      onClick={() => {
                        selectGroup(g);
                        switchRole('STUDENT');
                        setShowGroupSheet(false);
                      }}
                      className="flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5"
                      style={{
                        backgroundColor: c.surface,
                        borderColor: isSel ? c.accent : c.border,
                      }}
                    >
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-medium">
                          <span>{g}</span>
                          {isSel && <Check className="h-4 w-4" style={{ color: c.accent }} />}
                        </div>
                        <div className="text-xs" style={{ color: c.textSecondary }}>
                          {crs ? `${crs} курс · ` : ''}
                          {activeCount} занятий
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(g);
                        }}
                        className="p-1.5"
                      >
                        <Star
                          className="h-4 w-4"
                          style={{ color: isFav ? c.accent : c.textSecondary }}
                          fill={isFav ? c.accent : 'none'}
                        />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Local Lesson Note Editor Modal */}
      {editingNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div
            className="w-full max-w-md rounded-2xl border p-5"
            style={{ backgroundColor: c.bg, borderColor: c.border }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Заметка к занятию
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                  {editingNote.title}
                </p>
              </div>
              <button
                onClick={() => setEditingNote(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg"
                style={{ backgroundColor: c.surface }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <textarea
              value={editingNote.text}
              onChange={(e) => setEditingNote({ ...editingNote, text: e.target.value })}
              rows={3}
              maxLength={500}
              placeholder="Например: контрольная работа, принести макет…"
              className="mt-3.5 w-full rounded-lg border p-3 text-base outline-none sm:text-sm"
              style={{ backgroundColor: c.surface, borderColor: c.border, color: c.text }}
            />

            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  saveNote(editingNote.key, '');
                  setEditingNote(null);
                }}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: c.border, color: c.textSecondary }}
              >
                Очистить
              </button>
              <button
                onClick={() => {
                  saveNote(editingNote.key, editingNote.text);
                  setEditingNote(null);
                }}
                className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Background Photo Modal */}
      {showBgSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          onClick={() => setShowBgSheet(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border p-5 sm:rounded-2xl"
            style={{ backgroundColor: c.bg, borderColor: c.border }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-medium" style={{ fontFamily: 'var(--font-display)' }}>
                  Фон приложения
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                  Выберите своё фото с устройства и настройте читаемость расписания
                </p>
              </div>
              <button
                onClick={() => setShowBgSheet(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                style={{ backgroundColor: c.surface, borderColor: c.border }}
                aria-label="Закрыть"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="relative mt-4 h-36 w-full overflow-hidden rounded-xl border"
              style={{ borderColor: c.border, backgroundColor: c.surfaceMuted }}
            >
              {bgImage ? (
                <>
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
                    style={{
                      backgroundColor: isDark
                        ? `rgba(23, 23, 22, ${bgDim / 100})`
                        : `rgba(247, 246, 242, ${bgDim / 100})`,
                    }}
                  />
                  <div className="relative z-10 flex h-full items-center justify-center p-4">
                    <div
                      className="w-full max-w-[240px] rounded-lg border px-3.5 py-2.5"
                      style={{
                        backgroundColor: isDark ? 'rgba(31, 31, 29, 0.86)' : 'rgba(255, 255, 255, 0.88)',
                        borderColor: c.border,
                      }}
                    >
                      <div className="text-xs font-medium" style={{ color: c.accent }}>
                        1 пара · 08:30–10:00
                      </div>
                      <div className="mt-0.5 text-sm font-medium" style={{ color: c.text }}>
                        Пример карточки пары
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
                  <ImagePlus className="h-6 w-6" style={{ color: c.textSecondary }} />
                  <span className="text-xs" style={{ color: c.textSecondary }}>
                    Сейчас используется стандартный фон темы
                  </span>
                </div>
              )}
            </div>

            <input
              ref={bgInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                handleSelectBgFile(file);
              }}
            />

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={() => bgInputRef.current?.click()}
                disabled={bgProcessing}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: c.primaryBtnBg, color: c.primaryBtnText }}
              >
                <Upload className="h-4 w-4" />
                <span>{bgProcessing ? 'Обработка фото…' : bgImage ? 'Заменить фото' : 'Выбрать фото'}</span>
              </button>

              {bgImage && (
                <button
                  onClick={clearBackground}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium"
                  style={{ backgroundColor: c.surface, borderColor: c.border, color: c.accent }}
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Сбросить</span>
                </button>
              )}
            </div>

            {bgError && (
              <p className="mt-2.5 text-xs font-medium" style={{ color: c.accent }}>
                {bgError}
              </p>
            )}

            {bgImage && (
              <div className="mt-4 space-y-3 border-t pt-3.5" style={{ borderColor: c.border }}>
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: c.textSoft }}>Вуаль (читаемость текста)</span>
                    <span className="tabular-nums font-medium" style={{ color: c.text }}>
                      {bgDim}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={92}
                    value={bgDim}
                    onChange={(e) => setBgDim(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#783F46]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: c.textSoft }}>Размытие фона</span>
                    <span className="tabular-nums font-medium" style={{ color: c.text }}>
                      {bgBlur} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={16}
                    value={bgBlur}
                    onChange={(e) => setBgBlur(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#783F46]"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <OfflineIndicator colors={c} hasCachedData={Boolean(schedule)} />
    </div>
  );
}
