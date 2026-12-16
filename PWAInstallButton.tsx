import React, { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from './usePWAInstall';

export interface ThemeTokens {
  bg: string;
  surface: string;
  surfaceMuted: string;
  text: string;
  textSecondary: string;
  accent: string;
  accentActiveBg: string;
  accentActiveText: string;
  pine: string;
  border: string;
  primaryBtnBg: string;
  primaryBtnText: string;
}

export const PWAInstallButton: React.FC<{ colors: ThemeTokens }> = ({ colors: c }) => {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-opacity hover:opacity-90"
        style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>На экран</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors"
          style={{
            backgroundColor: c.surface,
            borderColor: c.accent,
            color: c.accent,
          }}
        >
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
          <span>На iPhone</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl border p-5 shadow-xl"
              style={{
                backgroundColor: c.bg,
                borderColor: c.border,
                color: c.text,
                paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/apple-touch-icon.png"
                    alt="КГК"
                    className="h-11 w-11 rounded-xl border object-cover"
                    style={{ borderColor: c.border }}
                  />
                  <div>
                    <h3
                      className="text-base font-medium leading-tight"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Добавить КГК на iPhone
                    </h3>
                    <p className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                      Будет открываться как обычное приложение
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg"
                  style={{ backgroundColor: c.surface }}
                  aria-label="Закрыть"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {isInAppBrowser && (
                <div
                  className="mt-3.5 rounded-lg border p-3 text-xs leading-relaxed"
                  style={{
                    backgroundColor: c.surface,
                    borderColor: c.accent,
                    color: c.text,
                  }}
                >
                  Вы открыли ссылку во встроенном браузере. Сначала нажмите на значок{' '}
                  <strong>Safari</strong> (компас в углу) — установка на экран «Домой» работает
                  через Safari.
                </div>
              )}

              <ol className="mt-4 space-y-3 text-sm">
                <li
                  className="flex items-start gap-3 rounded-xl border p-3"
                  style={{ backgroundColor: c.surface, borderColor: c.border }}
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-medium"
                    style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}
                  >
                    1
                  </span>
                  <div className="flex-1">
                    <div className="flex items-center gap-1.5 font-medium">
                      <span>Нажмите «Поделиться» в Safari</span>
                      <Share className="h-4 w-4 shrink-0" style={{ color: c.accent }} />
                    </div>
                    <p className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                      Иконка квадрата со стрелкой вверх на нижней панели (или в адресной строке).
                    </p>
                  </div>
                </li>

                <li
                  className="flex items-start gap-3 rounded-xl border p-3"
                  style={{ backgroundColor: c.surface, borderColor: c.border }}
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-medium"
                    style={{ backgroundColor: c.accentActiveBg, color: c.accentActiveText }}
                  >
                    2
                  </span>
                  <div className="flex-1">
                    <div className="flex items-center gap-1.5 font-medium">
                      <span>Выберите «На экран «Домой»»</span>
                      <PlusSquare className="h-4 w-4 shrink-0" style={{ color: c.pine }} />
                    </div>
                    <p className="mt-0.5 text-xs" style={{ color: c.textSecondary }}>
                      Пролистайте меню вниз (при необходимости нажмите «Ещё»), затем нажмите{' '}
                      <strong>«Добавить»</strong>.
                    </p>
                  </div>
                </li>
              </ol>

              <button
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-xl py-2.5 text-sm font-medium"
                style={{ backgroundColor: c.primaryBtnBg, color: c.primaryBtnText }}
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ colors: ThemeTokens; hasCachedData: boolean }> = ({
  colors: c,
  hasCachedData,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      className="fixed left-4 right-4 z-40 mx-auto flex max-w-md items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-lg"
      style={{
        bottom: 'calc(4.5rem + env(safe-area-inset-bottom))',
        backgroundColor: c.surface,
        borderColor: c.accent,
        color: c.text,
      }}
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" style={{ color: c.accent }} />
      <span>
        {hasCachedData
          ? 'Нет интернета — показано сохранённое расписание'
          : 'Нет подключения к интернету'}
      </span>
    </div>
  );
};
