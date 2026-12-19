import React from 'react';

/**
 * Оригинальный логотип «КГК» Кумертауского горного колледжа:
 * три стилизованные векторные буквы (трассированы с оригинала),
 * фирменный герб ГАПОУ КГК внутри первой буквы «К» и подписи
 * «КУМЕРТАУСКИЙ» / «ГОРНЫЙ КОЛЛЕДЖ».
 */

// Оригинальная угловатая рамка-силуэт с логотипа (белая основа + тёмно-синяя обводка)
const OUTER_BADGE_PATH = [
  'M-8.5,3.5',
  'L22.5,3.5',
  'L22.5,12.5',
  'L28,3.5',
  'L44.5,3.5',
  'L44.5,-8.5',
  'L106.5,-8.5',
  'L99.5,3.5',
  'L108.5,3.5',
  'L108.5,12',
  'L114,3.5',
  'L148.5,3.5',
  'L128,34.5',
  'L151.5,68.5',
  'L112.5,68.5',
  'L108.5,61',
  'L108.5,68.5',
  'L75.5,68.5',
  'L75.5,75.5',
  'L44.5,75.5',
  'L44.5,68.5',
  'L28,68.5',
  'L22.5,59',
  'L22.5,68.5',
  'L-8.5,68.5',
  'Z',
].join(' ');

// 8 отдельных полос/сегментов первой полосатой буквы «К»
const LEFT_K_STRIPES: ReadonlyArray<{ id: string; d: string }> = [
  // 1. Малый верхний клин под гербом (левая стойка)
  {
    id: 'stripe-1',
    d: 'M0,33.2 Q5.4,31.4 10.6,31.8 Q5.2,35.6 0,40.4 Z',
  },
  // 2. Длинная дуговая лента, рассекающая букву от левого края к верхнему плечу
  {
    id: 'stripe-2',
    d: 'M0,41.8 Q15.2,29.6 39.6,21.4 L34.4,29.4 Q17.4,34.4 0,45.4 Z',
  },
  // 3. Верхний правый диагональный сегмент плеча
  {
    id: 'stripe-3',
    d: 'M30.8,12 L48.2,12 L41.8,18.2 Q33.2,20.8 24.8,24.2 Z',
  },
  // 4. Основной блок нижней левой стойки
  {
    id: 'stripe-4',
    d: 'M0,49.4 Q8.0,45.2 16,42.2 L16,52.2 Q8.0,55.2 0,59.4 Z',
  },
  // 5. Верхний блок нижней правой диагонали
  {
    id: 'stripe-5',
    d: 'M21.2,40.8 Q29.4,38.4 37.8,37.4 L42.2,45.2 Q33.6,46.8 25.4,49.2 Z',
  },
  // 6. Нижний треугольник левой стойки
  {
    id: 'stripe-6',
    d: 'M16,54.8 L16,60 L5.8,60 Q10.8,57.0 16,54.8 Z',
  },
  // 7. Средняя тонкая полоса нижней правой диагонали
  {
    id: 'stripe-7',
    d: 'M27.2,52.2 Q35.6,49.4 43.8,47.8 L46.2,51.8 Q38.2,53.6 29.6,56.2 Z',
  },
  // 8. Нижний треугольник правой диагонали
  {
    id: 'stripe-8',
    d: 'M32.4,59.2 Q40.2,55.8 47.8,54.4 L51.0,60 L32.4,60 Z',
  },
];

// Фирменный маленький тёмно-синий треугольный клин в правом вырезе буквы «К»
const LEFT_K_NAVY_WEDGE = 'M46.8,26.8 L41.2,34.5 L46.8,41.6 Z';

// Центральная широкая геометрическая буква «Г»
const CENTER_G_STEM = 'M53,0 L68,0 L68,65 L53,65 Z';
const CENTER_G_BAR = 'M53,0 L89,0 L82,11.5 L53,11.5 Z';

// Правая буква «К» — разделена на ствол и две угловатые диагонали
const RIGHT_K_STEM = 'M85,12 L100,12 L100,60 L85,60 Z';
const RIGHT_K_ARM_TOP = 'M117,12 L132,12 L117,34.5 L101,34.5 Z';
const RIGHT_K_ARM_BOTTOM = 'M101,34.5 L117,34.5 L134,60 L119,60 Z';

const COLLEGE_NAVY = '#194282';

function KgkLogoComponent() {
  return (
    <svg
      className="kgk-splash-logo"
      viewBox="-14 -14 171 95"
      role="img"
      aria-label="Кумертауский горный колледж КГК"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        {/* Оригинальный насыщенный синий оттенок полосатой буквы «К» с фото */}
        <linearGradient id="kgk-left-k-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1B70BC" />
          <stop offset="100%" stopColor="#125AA1" />
        </linearGradient>

        {/* Мягкий диагональный световой блик строго внутри букв */}
        <linearGradient id="kgk-sheen-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="42%" stopColor="#FFFFFF" stopOpacity="0.48" />
          <stop offset="58%" stopColor="#DCEFFF" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        {/* ClipPath для последовательной прорисовки буквы «Г» без деформации формы */}
        <clipPath id="kgk-g-stem-clip">
          <rect className="kgk-g-stem-rect" x="52" y="0" width="17" height="66" />
        </clipPath>
        <clipPath id="kgk-g-bar-clip">
          <rect className="kgk-g-bar-rect" x="53" y="-1" width="38" height="14" />
        </clipPath>

        {/* Маска общего силуэта трёх букв для светового блика */}
        <mask id="kgk-sheen-mask">
          <g fill="#FFFFFF">
            {LEFT_K_STRIPES.map((s) => (
              <path key={s.id} d={s.d} />
            ))}
            <path d={LEFT_K_NAVY_WEDGE} />
            <path d={CENTER_G_STEM} />
            <path d={CENTER_G_BAR} />
            <path d={RIGHT_K_STEM} />
            <path d={RIGHT_K_ARM_TOP} />
            <path d={RIGHT_K_ARM_BOTTOM} />
          </g>
        </mask>
      </defs>

      {/* Белая основа с тонкой внешней кромкой и оригинальной тёмно-синей обводкой */}
      <g className="kgk-frame-bg">
        <path
          d={OUTER_BADGE_PATH}
          fill="#FFFFFF"
          stroke="#FFFFFF"
          strokeWidth="4.6"
          strokeLinejoin="miter"
          strokeMiterlimit="10"
        />
        <path
          d={OUTER_BADGE_PATH}
          fill="#FFFFFF"
          stroke={COLLEGE_NAVY}
          strokeWidth="2.1"
          strokeLinejoin="miter"
          strokeMiterlimit="10"
        />
      </g>

      {/* Верхняя подпись «КУМЕРТАУСКИЙ» над левой полкой рамки */}
      <text
        className="kgk-caption kgk-caption-top"
        x="-9.5"
        y="-1.0"
        textLength="50.5"
        lengthAdjust="spacingAndGlyphs"
        fill="#FFFFFF"
        fontFamily="'Onest Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        fontSize="5.2"
        fontWeight="700"
      >
        КУМЕРТАУСКИЙ
      </text>

      {/* Группа 1: Первая полосатая буква «К» */}
      <g className="kgk-letter-left-k">
        <g fill="url(#kgk-left-k-grad)">
          {LEFT_K_STRIPES.map((stripe, idx) => (
            <path
              key={stripe.id}
              className={`kgk-stripe kgk-stripe-${idx + 1}`}
              d={stripe.d}
            />
          ))}
        </g>
        <path
          className="kgk-k-wedge"
          d={LEFT_K_NAVY_WEDGE}
          fill={COLLEGE_NAVY}
        />
      </g>

      {/* Оригинальный герб ГАПОУ КГК внутри верхней части первой буквы «К» */}
      <image
        className="kgk-crest"
        href="/gerb.png"
        x="0"
        y="11.2"
        width="16"
        height="19.6"
        preserveAspectRatio="xMidYMid meet"
      />

      {/* Группа 2: Центральная широкая буква «Г» */}
      <g className="kgk-letter-g" fill={COLLEGE_NAVY}>
        <path d={CENTER_G_STEM} clipPath="url(#kgk-g-stem-clip)" />
        <path d={CENTER_G_BAR} clipPath="url(#kgk-g-bar-clip)" />
      </g>

      {/* Группа 3: Правая геометрическая буква «К» */}
      <g className="kgk-letter-right-k" fill={COLLEGE_NAVY}>
        <path className="kgk-rk-stem" d={RIGHT_K_STEM} />
        <path className="kgk-rk-top" d={RIGHT_K_ARM_TOP} />
        <path className="kgk-rk-bottom" d={RIGHT_K_ARM_BOTTOM} />
      </g>

      {/* Нижняя подпись «ГОРНЫЙ КОЛЛЕДЖ» под правой полкой рамки */}
      <text
        className="kgk-caption kgk-caption-bottom"
        x="80.2"
        y="76.9"
        textLength="71.0"
        lengthAdjust="spacingAndGlyphs"
        fill="#FFFFFF"
        fontFamily="'Onest Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        fontSize="5.2"
        fontWeight="700"
      >
        ГОРНЫЙ КОЛЛЕДЖ
      </text>

      {/* Мягкий диагональный блик, ограниченный маской букв */}
      <g mask="url(#kgk-sheen-mask)">
        <g transform="rotate(-18 68 32)">
          <rect
            className="kgk-sheen-beam"
            x="-70"
            y="-40"
            width="42"
            height="150"
            fill="url(#kgk-sheen-grad)"
          />
        </g>
      </g>
    </svg>
  );
}

export const KgkLogo = React.memo(KgkLogoComponent);
