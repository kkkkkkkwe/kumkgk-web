import React, { useEffect, useMemo, useRef } from 'react';

const VIEW_W = 300;
const VIEW_H = 240;
const CX = 178;
const CY = 112;
const SAMPLES = 32;
const TWO_PI = Math.PI * 2;
const FRAME_INTERVAL_MS = 1000 / 30;

interface ContourBase {
  rx: number;
  ry: number;
  cosA: number;
  sinA: number;
}

interface ContourGroupConfig {
  id: string;
  className: string;
  count: number;
  baseRx: number;
  stepRx: number;
  baseRy: number;
  stepRy: number;
  tiltDeg: number;
  tiltStepDeg: number;
  durationMs: number;
  phaseOffset: number;
  amp: number;
  phaseShift: number;
  contours: ContourBase[];
}

function makeGroup(
  id: string,
  className: string,
  count: number,
  baseRx: number,
  stepRx: number,
  baseRy: number,
  stepRy: number,
  tiltDeg: number,
  tiltStepDeg: number,
  durationMs: number,
  phaseOffset: number,
  amp: number,
  phaseShift: number,
): ContourGroupConfig {
  const contours: ContourBase[] = Array.from({ length: count }, (_, i) => {
    const rad = ((tiltDeg + i * tiltStepDeg) * Math.PI) / 180;
    return {
      rx: baseRx + i * stepRx,
      ry: baseRy + i * stepRy,
      cosA: Math.cos(rad),
      sinA: Math.sin(rad),
    };
  });

  return {
    id,
    className,
    count,
    baseRx,
    stepRx,
    baseRy,
    stepRy,
    tiltDeg,
    tiltStepDeg,
    durationMs,
    phaseOffset,
    amp,
    phaseShift,
    contours,
  };
}

// 3 основные угловые фигуры концентрических контуров + 3 малые самостоятельные фигуры (25–35%)
const GROUPS: readonly ContourGroupConfig[] = [
  // 1. Правый верхний угол — крупная фигура (как на главной карточке, цикл 22с)
  makeGroup('main-tr', 'kgk-splash-contours kgk-contours-tr', 16, 64, 7.0, 26, 4.0, -58, 2.0, 22_000, 0, 6.2, 0.08),
  // 2. Левый нижний угол — зеркальная фигура меньшего размера (цикл 22с, сдвиг фазы)
  makeGroup('main-bl', 'kgk-splash-contours kgk-contours-bl', 12, 58, 7.2, 24, 4.2, -56, 2.1, 22_000, 2.1, 5.4, 0.085),
  // 3. Правый нижний угол — небольшая основная фигура (цикл 22с, своя фаза)
  makeGroup('main-br', 'kgk-splash-contours kgk-contours-br', 10, 54, 7.4, 24, 4.3, -44, 2.2, 22_000, 4.2, 4.8, 0.09),
  // 4. Малая фигура внутри правого верхнего угла (~31%, свой цикл 17с)
  makeGroup('mini-tr', 'kgk-splash-contours kgk-contours-mini-tr', 6, 42, 9.5, 22, 6.2, -32, 3.0, 17_000, 1.0, 3.6, 0.095),
  // 5. Малая фигура в левом нижнем углу (~29%, свой цикл 26с)
  makeGroup('mini-bl', 'kgk-splash-contours kgk-contours-mini-bl', 5, 44, 10.5, 24, 6.8, -22, 3.5, 26_000, 3.2, 3.8, 0.08),
  // 6. Малая фигура в правом нижнем углу (~26%, свой цикл 19с)
  makeGroup('mini-br', 'kgk-splash-contours kgk-contours-mini-br', 5, 40, 10.2, 22, 6.5, 26, 3.2, 19_000, 5.0, 3.4, 0.09),
];

const THETAS = Array.from({ length: SAMPLES }, (_, k) => (TWO_PI * k) / SAMPLES);
const COS_T = THETAS.map((t) => Math.cos(t));
const SIN_T = THETAS.map((t) => Math.sin(t));

function buildWavePath(group: ContourGroupConfig, index: number, tau: number, amp: number): string {
  const { rx, ry, cosA, sinA } = group.contours[index];
  const n = SAMPLES;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const shift = group.phaseShift;

  for (let k = 0; k < n; k++) {
    const theta = THETAS[k];
    const dr =
      amp === 0
        ? 0
        : amp *
          (0.58 * Math.sin(2 * theta + tau - index * shift) +
            0.24 * Math.cos(3 * theta - tau + index * shift * 0.75) +
            0.18 * Math.sin(2 * theta - tau - index * shift * 1.1));
    const ex = (rx + dr) * COS_T[k];
    const ey = (ry + dr * 0.72) * SIN_T[k];
    xs[k] = CX + ex * cosA - ey * sinA;
    ys[k] = CY + ex * sinA + ey * cosA;
  }

  let d = `M${xs[0].toFixed(1)} ${ys[0].toFixed(1)}`;
  for (let k = 0; k < n; k++) {
    const p0 = (k - 1 + n) % n;
    const p1 = k;
    const p2 = (k + 1) % n;
    const p3 = (k + 2) % n;
    const c1x = xs[p1] + (xs[p2] - xs[p0]) / 6;
    const c1y = ys[p1] + (ys[p2] - ys[p0]) / 6;
    const c2x = xs[p2] - (xs[p3] - xs[p1]) / 6;
    const c2y = ys[p2] - (ys[p3] - ys[p1]) / 6;
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${xs[p2].toFixed(1)} ${ys[p2].toFixed(1)}`;
  }
  return `${d}Z`;
}

function SplashBackgroundComponent() {
  const pathRefs = useRef<Array<Array<SVGPathElement | null>>>(
    GROUPS.map((g) => Array(g.count).fill(null)),
  );

  const staticGroupPaths = useMemo(
    () =>
      GROUPS.map((group) =>
        group.contours.map((_, i) => buildWavePath(group, i, group.phaseOffset, 0)),
      ),
    [],
  );

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let rafId: number | null = null;
    let lastDraw = 0;
    const start = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || now - lastDraw < FRAME_INTERVAL_MS) return;
      lastDraw = now;

      const elapsed = now - start;
      for (let gIdx = 0; gIdx < GROUPS.length; gIdx++) {
        const group = GROUPS[gIdx];
        const refs = pathRefs.current[gIdx];
        const tau = ((elapsed % group.durationMs) / group.durationMs) * TWO_PI + group.phaseOffset;

        for (let i = 0; i < group.count; i++) {
          const node = refs[i];
          if (node) {
            node.setAttribute('d', buildWavePath(group, i, tau, group.amp));
          }
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="kgk-splash-bg" aria-hidden="true">
      {/* 3 перекрывающихся мягких градиентных слоя */}
      <div className="kgk-bg-layer kgk-bg-layer-1" />
      <div className="kgk-bg-layer kgk-bg-layer-2" />
      <div className="kgk-bg-layer kgk-bg-layer-3" />

      {/* 3 очень слабых радиальных световых пятна для глубины и атмосферы */}
      <div className="kgk-bg-spot kgk-bg-spot-tr" />
      <div className="kgk-bg-spot kgk-bg-spot-bl" />
      <div className="kgk-bg-spot kgk-bg-spot-br" />

      {/* Контейнер с мягкой очисткой центральной зоны вокруг логотипа КГК */}
      <div className="kgk-splash-contours-wrap">
        {GROUPS.map((group, gIdx) => (
          <svg
            key={group.id}
            className={group.className}
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {staticGroupPaths[gIdx].map((d, i) => (
              <path
                key={i}
                ref={(el) => {
                  pathRefs.current[gIdx][i] = el;
                }}
                d={d}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        ))}
      </div>
    </div>
  );
}

export const SplashBackground = React.memo(SplashBackgroundComponent);
