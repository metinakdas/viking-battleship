import { describe, expect, it } from 'vitest';

import { PIXEL_ART } from './pixelArt';
import { gridToPaths, rectsToPaths, type PixelPath } from './pixelPaths';

/** Yolları yeniden piksel ızgarasına çevirir (yalnızca bu yardımcıların ürettiği biçim). */
function rasterPaths(w: number, h: number, paths: PixelPath[]): (string | undefined)[] {
  const grid: (string | undefined)[] = new Array(w * h);
  for (const { fill, d } of paths)
    for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      const [x, y, len] = [Number(m[1]), Number(m[2]), Number(m[3])];
      for (let i = 0; i < len; i++) {
        expect(grid[y * w + x + i]).toBeUndefined(); // yollar çakışmaz
        grid[y * w + x + i] = fill;
      }
    }
  return grid;
}

/** Kareleri sırayla boyayan başvuru çizimi. */
function rasterRects(
  w: number,
  h: number,
  rects: readonly (readonly [number, number, number, number, string])[],
) {
  const grid: (string | undefined)[] = new Array(w * h);
  for (const [x, y, rw, rh, fill] of rects)
    for (let yy = y; yy < y + rh; yy++)
      for (let xx = x; xx < x + rw; xx++) if (xx < w && yy < h) grid[yy * w + xx] = fill;
  return grid;
}

describe('piksel yolları', () => {
  it('üst üste binen karelerde sonraki renk görünür, renk başına tek yol', () => {
    const paths = rectsToPaths(4, 2, [
      [0, 0, 4, 2, '#000000'],
      [1, 0, 2, 1, '#ffffff'],
    ]);
    expect(paths).toEqual([
      { fill: '#000000', d: 'M0 0h1v1h-1zM3 0h1v1h-1zM0 1h4v1h-4z' },
      { fill: '#ffffff', d: 'M1 0h2v1h-2z' },
    ]);
  });

  it('tüm piksel sanatlar kare kare çizimle birebir aynı', () => {
    for (const art of Object.values(PIXEL_ART))
      expect(rasterPaths(art.w, art.h, rectsToPaths(art.w, art.h, art.rects))).toEqual(
        rasterRects(art.w, art.h, art.rects),
      );
  });

  it('ızgaradan yol: boş hücreler atlanır', () => {
    const rows = ['#.#', '###'];
    expect(gridToPaths(3, 2, (x, y) => (rows[y]?.[x] === '#' ? 'c' : undefined))).toEqual([
      { fill: 'c', d: 'M0 0h1v1h-1zM2 0h1v1h-1zM0 1h3v1h-3z' },
    ]);
  });
});
