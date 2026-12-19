import React, { useEffect, useMemo, useRef } from 'react';

const CONTOUR_ANIMATION = {
  // Включение/выключение всей анимации (false — исходные статичные линии)
  enabled: true,
  // Длительность полного бесшовного цикла деформации формы (сек)
  morphDuration: 18,
  // Максимальная амплитуда органической волны в пикселях
  morphAmplitude: 9,
  // Фазовое смещение волны между соседними контурами (радианы, 0.06–0.10)
  phaseShift: 0.08,
  // Максимальный масштаб плавного дыхания композиции
  breathingScale: 1.035,
  // Длительность цикла дыхания (сек)
  breathingDuration: 16,
  // Амплитуда едва заметного покачивания угла наклона (градусы)
  rotationAngle: 1.5,
  // Длительность цикла микроповорота (сек)
  rotationDuration: 32,
  // Максимальный горизонтальный сдвиг центра (px)
  floatingX: 4,
  // Максимальный вертикальный сдвиг центра (px)
  floatingY: 3,
  // Длительность цикла плавного смещения (сек)
  floatingDuration: 20,
};

// Исходная геометрия декоративных контуров карточки «Сегодня»
const VIEW_W = 300;
const VIEW_H = 240;
const CX = 178;
const CY = 112;
const CONTOUR_COUNT = 16;
const SAMPLE_POINTS = 36;
const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const TWO_PI = Math.PI * 2;

interface ContourBase {
  rx: number;
  ry: number;
  cosA: number;
  sinA: number;
}

const CONTOURS: ContourBase[] = Array.from({ length: CONTOUR_COUNT }, (_, i) => {
  const rad = ((-58 + i * 2) * Math.PI) / 180;
  return {
    rx: 64 + i * 7,
    ry: 26 + i * 4,
    cosA: Math.cos(rad),
    sinA: Math.sin(rad),
  };
});

const THETAS: number[] = Array.from(
  { length: SAMPLE_POINTS },
  (_, k) => (TWO_PI * k) / SAMPLE_POINTS,
);
const COS_THETAS: number[] = THETAS.map((t) => Math.cos(t));
const SIN_THETAS: number[] = THETAS.map((t) => Math.sin(t));

/**
 * Рассчитывает плавную периодическую волну деформации без резких скачков.
 * Фаза распространяется от внутренних контуров к внешним за счёт phaseShift.
 */
function sampleRadialWave(index: number, theta: number, tau: number, amp: number, shift: number): number {
  if (amp === 0) return 0;
  const p1 = 2 * theta + tau - index * shift;
  const p2 = 3 * theta - tau + index * shift * 0.75;
  const p3 = 2 * theta - tau - index * shift * 1.1;
  return amp * (0.58 * Math.sin(p1) + 0.24 * Math.cos(p2) + 0.18 * Math.sin(p3));
}

/**
 * Строит гладкий замкнутый SVG-путь (Catmull-Rom → cubic Bezier)
 * на основе исходного эллипса с текущей волновой деформацией.
 */
function buildContourPath(index: number, tau: number, amp: number, shift: number): string {
  const { rx, ry, cosA, sinA } = CONTOURS[index];
  const n = SAMPLE_POINTS;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);

  for (let k = 0; k < n; k++) {
    const dr = sampleRadialWave(index, THETAS[k], tau, amp, shift);
    // Чуть меньшая амплитуда по малой полуоси гарантирует отсутствие пересечений при Δry = 4px
    const ex = (rx + dr) * COS_THETAS[k];
    const ey = (ry + dr * 0.72) * SIN_THETAS[k];
    xs[k] = CX + ex * cosA - ey * sinA;
    ys[k] = CY + ex * sinA + ey * cosA;
  }

  let d = `M${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let k = 0; k < n; k++) {
    const p0 = (k - 1 + n) % n;
    const p1 = k;
    const p2 = (k + 1) % n;
    const p3 = (k + 2) % n;

    const c1x = xs[p1] + (xs[p2] - xs[p0]) / 6;
    const c1y = ys[p1] + (ys[p2] - ys[p0]) / 6;
    const c2x = xs[p2] - (xs[p3] - xs[p1]) / 6;
    const c2y = ys[p2] - (ys[p3] - ys[p1]) / 6;

    d += `C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${xs[p2].toFixed(2)} ${ys[p2].toFixed(2)}`;
  }
  return `${d}Z`;
}

function AnimatedContoursComponent() {
  const containerRef = useRef<HTMLDivElement>(null);
  const pathRefs = useRef<Array<SVGPathElement | null>>([]);

  // Исходные статичные контуры для мгновенного первого рендера и режима prefers-reduced-motion
  const staticPaths = useMemo(
    () => CONTOURS.map((_, i) => buildContourPath(i, 0, 0, 0)),
    [],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Синхронизируем параметры CSS-трансформаций с объектом CONTOUR_ANIMATION
    el.style.setProperty('--contour-scale', String(CONTOUR_ANIMATION.breathingScale));
    el.style.setProperty('--contour-breath-dur', `${CONTOUR_ANIMATION.breathingDuration}s`);
    el.style.setProperty('--contour-rot', `${CONTOUR_ANIMATION.rotationAngle}deg`);
    el.style.setProperty('--contour-rot-dur', `${CONTOUR_ANIMATION.rotationDuration}s`);
    el.style.setProperty('--contour-x', `${CONTOUR_ANIMATION.floatingX}px`);
    el.style.setProperty('--contour-y', `${CONTOUR_ANIMATION.floatingY}px`);
    el.style.setProperty('--contour-float-dur', `${CONTOUR_ANIMATION.floatingDuration}s`);

    const applyStatic = () => {
      for (let i = 0; i < CONTOUR_COUNT; i++) {
        pathRefs.current[i]?.setAttribute('d', staticPaths[i]);
      }
      el.dataset.motion = 'off';
    };

    if (!CONTOUR_ANIMATION.enabled) {
      applyStatic();
      return;
    }

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let prefersReduced = Boolean(reducedMotionQuery?.matches);
    let isTabVisible = !document.hidden;
    let isInViewport = true;
    let rafId: number | null = null;
    let lastDrawTime = 0;
    let originTime = performance.now();
    let pausedAt: number | null = null;

    const durationMs = Math.max(1000, CONTOUR_ANIMATION.morphDuration * 1000);
    const amp = CONTOUR_ANIMATION.morphAmplitude;
    const shift = CONTOUR_ANIMATION.phaseShift;

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pausedAt === null) {
        pausedAt = performance.now();
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastDrawTime < FRAME_INTERVAL_MS) return;
      lastDrawTime = now;

      const tau = (((now - originTime) % durationMs) / durationMs) * TWO_PI;
      for (let i = 0; i < CONTOUR_COUNT; i++) {
        const node = pathRefs.current[i];
        if (node) {
          node.setAttribute('d', buildContourPath(i, tau, amp, shift));
        }
      }
    };

    const syncPlayback = () => {
      if (prefersReduced) {
        stopLoop();
        applyStatic();
        return;
      }

      const shouldRun = isTabVisible && isInViewport;
      el.dataset.motion = shouldRun ? 'on' : 'paused';

      if (shouldRun) {
        if (rafId === null) {
          const now = performance.now();
          if (pausedAt !== null) {
            // Сохраняем текущую фазу без скачка после возвращения на вкладку
            originTime += now - pausedAt;
            pausedAt = null;
          }
          lastDrawTime = now - FRAME_INTERVAL_MS;
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
      }
    };

    const handleVisibility = () => {
      isTabVisible = !document.hidden;
      syncPlayback();
    };

    const handleMotionPref = (event: MediaQueryListEvent) => {
      prefersReduced = event.matches;
      syncPlayback();
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          isInViewport = entries.some((entry) => entry.isIntersecting);
          syncPlayback();
        },
        { threshold: 0 },
      );
      observer.observe(el);
    }

    document.addEventListener('visibilitychange', handleVisibility);
    reducedMotionQuery?.addEventListener?.('change', handleMotionPref);
    syncPlayback();

    return () => {
      stopLoop();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
      reducedMotionQuery?.removeEventListener?.('change', handleMotionPref);
    };
  }, [staticPaths]);

  return (
    <div ref={containerRef} className="orbits" data-motion="on" aria-hidden="true">
      <div className="orbits-breath">
        <svg className="orbits-svg" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} aria-hidden="true">
          {staticPaths.map((d, i) => (
            <path
              key={i}
              ref={(node) => {
                pathRefs.current[i] = node;
              }}
              d={d}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}

export const AnimatedContours = React.memo(AnimatedContoursComponent);
