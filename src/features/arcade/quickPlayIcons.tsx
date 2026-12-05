import { memo } from 'react';
import Svg, { Path } from 'react-native-svg';

import { PixelIcon } from './pixelIcons';
import { gridToPaths, type PixelPath } from './pixelPaths';

/**
 * Hızlı oyun girişinin piksel simgeleri: avatar kalemi, zar ve sosyal giriş işaretleri.
 * Sosyal işaretler marka çizimi değil, tanınır birer piksel harf/siluet.
 */

const glyphCache = new Map<string, PixelPath[]>();

/**
 * Çok renkli küçük piksel çizim: satırdaki her harf palette bir renk, '.' boş. Renk başına tek
 * yol (aynı görüntü, piksel başına bir SVG düğümü yerine birkaç).
 */
const PixelGlyph = memo(function PixelGlyph({
  rows,
  palette,
  size,
}: {
  rows: readonly string[];
  palette: Record<string, string>;
  size: number;
}) {
  const w = rows[0]?.length ?? 0;
  const h = rows.length;
  return (
    <Svg
      width={(size * w) / h}
      height={size}
      viewBox={`0 0 ${w} ${h}`}
      {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
      aria-hidden
    >
      {glyphPaths(rows, palette).map(({ fill, d }) => (
        <Path key={fill} d={d} fill={fill} />
      ))}
    </Svg>
  );
});

function glyphPaths(rows: readonly string[], palette: Record<string, string>): PixelPath[] {
  const key = rows.join('/') + '|' + Object.entries(palette).join(';');
  let hit = glyphCache.get(key);
  if (!hit) {
    hit = gridToPaths(rows[0]?.length ?? 0, rows.length, (x, y) => palette[rows[y]?.[x] ?? '.']);
    glyphCache.set(key, hit);
  }
  return hit;
}

const DIE = [
  '.#########.',
  '#wwwwwwwww#',
  '#wkkwwwwww#',
  '#wkkwwwwww#',
  '#wwwwkkwww#',
  '#wwwwkkwww#',
  '#wwwwwwkkw#',
  '#wwwwwwkkw#',
  '#wwwwwwwww#',
  '.#########.',
];

/** Zar (rastgele avatar). */
export function DiceIcon({ size }: { size: number }) {
  return (
    <PixelGlyph rows={DIE} palette={{ '#': '#1a1030', w: '#f3ead0', k: '#1a1030' }} size={size} />
  );
}

const PENCIL = [
  '.........kk.',
  '........kppk',
  '.......kpppk',
  '......kmppk.',
  '.....khmmk..',
  '....khyok...',
  '...khyok....',
  '..khyok.....',
  '.kwyok......',
  '.kwwk.......',
  'kgwk........',
  'kkk.........',
];

/** Kalem (avatarı değiştir rozeti): pembe silgi, metal bilezik, sarı gövde, ahşap uç. */
export function PencilIcon({ size }: { size: number }) {
  return (
    <PixelGlyph
      rows={PENCIL}
      palette={{
        k: '#1a1030',
        p: '#ff7aa8',
        m: '#c9d1dc',
        h: '#fff2a8',
        y: '#ffc12e',
        o: '#d9861a',
        w: '#f3d9a4',
        g: '#3a3550',
      }}
      size={size}
    />
  );
}

const GOOGLE = [
  '...rrrr...',
  '.rrrrrrrr.',
  'rrr....rr.',
  'yy........',
  'yy...bbbbb',
  'yy...bbbbb',
  'gg......bb',
  'ggg....bb.',
  '.gggggggb.',
  '...gggg...',
];
const X_MARK = [
  '##.....##',
  '###...###',
  '.###.###.',
  '..#####..',
  '...###...',
  '..#####..',
  '.###.###.',
  '###...###',
  '##.....##',
];
const GITHUB = [
  '#........#',
  '##......##',
  '##########',
  '##########',
  '##..##..##',
  '##########',
  '.########.',
  '..######..',
  '...#..#...',
  '..##..##..',
];

export type SocialProvider = 'google' | 'x' | 'github';

/** Sosyal giriş işareti; X ve GitHub tek renk (yazı rengi), Google dört renk. */
export function SocialIcon({
  provider,
  color,
  size,
}: {
  provider: SocialProvider;
  color: string;
  size: number;
}) {
  if (provider === 'google') {
    return (
      <PixelGlyph
        rows={GOOGLE}
        palette={{ r: '#ea4335', y: '#fbbc05', g: '#34a853', b: '#4285f4' }}
        size={size}
      />
    );
  }
  const rows = provider === 'x' ? X_MARK : GITHUB;
  return (
    <PixelIcon
      rows={rows}
      color={color}
      width={(size * (rows[0]?.length ?? 1)) / rows.length}
      height={size}
    />
  );
}
