import { memo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

import { gridToPaths } from './pixelPaths';
import { A } from './theme';

/** Simgenin '#' pikselleri tek yol (aynı görüntü, piksel başına bir SVG düğümü yerine bir). */
const pathCache = new WeakMap<readonly string[], string>();
function iconPath(rows: readonly string[]) {
  let d = pathCache.get(rows);
  if (d === undefined) {
    const w = rows[0]?.length ?? 0;
    d = gridToPaths(w, rows.length, (x, y) => (rows[y]?.[x] === '#' ? '#' : undefined))[0]?.d ?? '';
    pathCache.set(rows, d);
  }
  return d;
}

/**
 * Tek renkli piksel simgeler: her satır bir piksel sırası, '#' dolu. Masaüstü üst çubuğu
 * (chrome.tsx) ve telefon kabuğu (mobile.tsx) aynı simgeleri kullanır. memo: üst ekran her
 * render olduğunda (sayaç, nişan) simge yeniden çizilmez.
 */
export const PixelIcon = memo(function PixelIcon({
  rows,
  color,
  width,
  height,
  flip,
}: {
  rows: readonly string[];
  color: string;
  width: number;
  height: number;
  /** Sağdan sola dillerde yön simgelerini aynala. */
  flip?: boolean;
}) {
  const w = rows[0]?.length ?? 0;
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${w} ${rows.length}`}
      style={flip ? { transform: [{ scaleX: -1 }] } : undefined}
      {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
      aria-hidden
    >
      <Path d={iconPath(rows)} fill={color} />
    </Svg>
  );
});

const SUN = [
  '.....#.....',
  '.#.......#.',
  '...#####...',
  '..#######..',
  '..#######..',
  '#.#######.#',
  '..#######..',
  '..#######..',
  '...#####...',
  '.#.......#.',
  '.....#.....',
];
const MOON = [
  '....####...',
  '..###......',
  '.###.......',
  '.##........',
  '###........',
  '###........',
  '###.......#',
  '.###.....##',
  '.#######.#.',
  '..######...',
  '....###....',
];

/** Tema simgesi: gündüz güneş, gece ay. */
export function SunMoonIcon({ day, size = 33 }: { day: boolean; size?: number }) {
  return (
    <PixelIcon
      rows={day ? SUN : MOON}
      color={day ? A.yellow : A.periwinkle}
      width={size}
      height={size}
    />
  );
}

const BACK = [
  '....#......',
  '...##......',
  '..###......',
  '.##########',
  '###########',
  '.##########',
  '..###......',
  '...##......',
  '....#......',
];

/** Piksel "◀" geri oku. */
export function BackIcon({
  width = 30,
  height = 26,
  flip,
}: {
  width?: number;
  height?: number;
  flip?: boolean;
}) {
  return <PixelIcon rows={BACK} color={A.text} width={width} height={height} flip={flip} />;
}

export function SpeakerIcon({ on, size = 30 }: { on: boolean; size?: number }) {
  const c = on ? A.text : A.muted;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
    >
      <Rect x={1} y={3} width={2} height={4} fill={c} />
      <Rect x={3} y={2} width={1} height={6} fill={c} />
      <Rect x={4} y={1} width={1} height={8} fill={c} />
      {on ? (
        <>
          <Rect x={6} y={4} width={1} height={2} fill={c} />
          <Rect x={7} y={2} width={1} height={1} fill={c} />
          <Rect x={8} y={3} width={1} height={4} fill={c} />
          <Rect x={7} y={7} width={1} height={1} fill={c} />
        </>
      ) : (
        <>
          <Rect x={6} y={3} width={1} height={1} fill={A.red} />
          <Rect x={7} y={4} width={1} height={2} fill={A.red} />
          <Rect x={8} y={3} width={1} height={1} fill={A.red} />
          <Rect x={6} y={6} width={1} height={1} fill={A.red} />
          <Rect x={8} y={6} width={1} height={1} fill={A.red} />
        </>
      )}
    </Svg>
  );
}

/* ───────────── Telefon alt sekme çubuğu simgeleri (11×11) ───────────── */

export const TAB_ICONS = {
  /** Oyna: çapa */
  lobby: [
    '....###....',
    '....#.#....',
    '....###....',
    '..#######..',
    '.....#.....',
    '.....#.....',
    '#....#....#',
    '##...#...##',
    '.##..#..##.',
    '..#######..',
    '....###....',
  ],
  /** Dostlar: iki kaptan */
  friends: [
    '.###...###.',
    '#####.#####',
    '#####.#####',
    '.###...###.',
    '...........',
    '#####.#####',
    '#####.#####',
    '#####.#####',
    '#####.#####',
    '#####.#####',
    '...........',
  ],
  /** Market: sandık */
  shop: [
    '...#####...',
    '..#.....#..',
    '..#.....#..',
    '###########',
    '#.........#',
    '#####.#####',
    '####...####',
    '#####.#####',
    '#.........#',
    '###########',
    '...........',
  ],
  /** Rekorlar: kupa */
  scores: [
    '###########',
    '#.#######.#',
    '#.#######.#',
    '.#.#####.#.',
    '..#######..',
    '...#####...',
    '....###....',
    '.....#.....',
    '.....#.....',
    '...#####...',
    '..#######..',
  ],
  /** Profil: tek kaptan */
  profile: [
    '...#####...',
    '..#######..',
    '..#######..',
    '..#######..',
    '...#####...',
    '...........',
    '.#########.',
    '###########',
    '###########',
    '###########',
    '###########',
  ],
} as const;

/** Kapat "✕" (telefon pencereleri). */
export const CLOSE_ICON = [
  '##.....##',
  '###...###',
  '.###.###.',
  '..#####..',
  '...###...',
  '..#####..',
  '.###.###.',
  '###...###',
  '##.....##',
] as const;

/** Telefonu dik çevir uyarısındaki telefon (dikey). */
export const PHONE_ICON = [
  '###########',
  '#.........#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.#######.#',
  '#.........#',
  '#....#....#',
  '#.........#',
  '###########',
] as const;

/** Sağa ok "▸" (liste satırları). */
export const CHEVRON_ICON = [
  '#....',
  '##...',
  '###..',
  '####.',
  '###..',
  '##...',
  '#....',
] as const;
