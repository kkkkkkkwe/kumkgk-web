import React, { useEffect, useState } from 'react';
import { KgkLogo } from './KgkLogo';
import { SplashBackground } from './SplashBackground';
import './SplashScreen.css';

// Глобальный флаг гарантирует однократный показ при холодной загрузке
// и защищает от двойного запуска анимации в React StrictMode.
let splashCompletedThisLoad = false;

const TOTAL_DURATION_MS = 2120;
const REDUCED_DURATION_MS = 560;

export const SplashScreen = React.memo(function SplashScreen() {
  const [visible, setVisible] = useState(() => !splashCompletedThisLoad);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (!visible) return;

    const prefersReduced = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    );

    const fadeStartMs = prefersReduced ? 220 : 1800;
    const unmountMs = prefersReduced ? REDUCED_DURATION_MS : TOTAL_DURATION_MS;

    const fadeTimer = window.setTimeout(() => {
      setExiting(true);
    }, fadeStartMs);

    const unmountTimer = window.setTimeout(() => {
      splashCompletedThisLoad = true;
      setVisible(false);
    }, unmountMs);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(unmountTimer);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className={`kgk-splash${exiting ? ' kgk-splash-exit' : ''}`}
      aria-hidden="true"
    >
      <SplashBackground />
      <div className="kgk-splash-stage">
        <div className="kgk-splash-logo-wrap">
          <KgkLogo />
        </div>
      </div>
    </div>
  );
});
