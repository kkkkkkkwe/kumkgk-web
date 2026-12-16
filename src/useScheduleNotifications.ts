import { useCallback, useEffect, useState } from 'react';

const NOTIFY_ENABLED_KEY = 'kgk_notify_enabled';

export type NotificationStatus = 'supported' | 'unsupported' | 'denied';

function getInitialSupported(): NotificationStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  return 'supported';
}

export async function dispatchScheduleNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'kgk-schedule-update',
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag: 'kgk-schedule-update',
    });
  } catch {
    // Ignore browser notification exceptions silently
  }
}

export function useScheduleNotifications() {
  const [status, setStatus] = useState<NotificationStatus>(getInitialSupported);
  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) return false;
      return localStorage.getItem(NOTIFY_ENABLED_KEY) === '1' && Notification.permission === 'granted';
    } catch {
      return false;
    }
  });
  const [noticeHint, setNoticeHint] = useState('');

  useEffect(() => {
    setStatus(getInitialSupported());
  }, []);

  const toggleNotifications = useCallback(async () => {
    setNoticeHint('');
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatus('unsupported');
      setNoticeHint(
        'В этом браузере уведомления недоступны. На iPhone добавьте сайт на экран «Домой», а для фоновых уведомлений используйте Android-приложение.',
      );
      return;
    }

    if (enabled) {
      setEnabled(false);
      try {
        localStorage.setItem(NOTIFY_ENABLED_KEY, '0');
      } catch {
        // ignore
      }
      setNoticeHint('Уведомления об обновлениях отключены.');
      return;
    }

    if (Notification.permission === 'denied') {
      setStatus('denied');
      setNoticeHint('Разрешите уведомления в настройках сайта в браузере.');
      return;
    }

    const permission =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();

    if (permission === 'granted') {
      setStatus('supported');
      setEnabled(true);
      try {
        localStorage.setItem(NOTIFY_ENABLED_KEY, '1');
      } catch {
        // ignore
      }
      await dispatchScheduleNotification(
        'Уведомления КГК включены',
        'Сообщим о новом дне или заменах в выбранном расписании, когда приложение открыто.',
      );
    } else {
      if (permission === 'denied') setStatus('denied');
      setNoticeHint('Разрешение на уведомления не выдано.');
    }
  }, [enabled]);

  return {
    notifySupported: status,
    notifyEnabled: enabled,
    noticeHint,
    clearNoticeHint: () => setNoticeHint(''),
    toggleNotifications,
  };
}
