/**
 * Piksel sanatı SVG'de renk başına tek yol (<path>) olarak çizmek için yardımcılar. Yüzlerce
 * <Rect> yerine birkaç <Path>: aynı görüntü (shapeRendering crispEdges, opak renkler), çok daha az
 * bileşen ve DOM düğümü; ekran açılışı ve yeniden çizim hızlanır.
 */

export type PixelPath = { fill: string; d: string };

/** [x, y, genişlik, yükseklik, renk]: sırayla boyanır, sonraki öncekinin üstüne biner. */
export type PixelRect = readonly [number, number, number, number, string];

/**
 * Kareleri önce son görünüme (w×h ızgara) boyar, sonra her satırdaki aynı renkli dizileri renk
 * başına tek yolda toplar. Üst üste binen karelerde sıra korunur: yalnızca en üstteki renk görünür.
 */
export function rectsToPaths(w: number, h: number, rects: readonly PixelRect[]): PixelPath[] {
  const grid: (string | undefined)[] = new Array(w * h);
  for (const [rx, ry, rw, rh, fill] of rects)
    for (let y = Math.max(0, ry); y < Math.min(h, ry + rh); y++)
      for (let x = Math.max(0, rx); x < Math.min(w, rx + rw); x++) grid[y * w + x] = fill;
  return gridToPaths(w, h, (x, y) => grid[y * w + x]);
}

/** Izgaradan (hücre rengi ya da boş) renk başına yol. */
export function gridToPaths(
  w: number,
  h: number,
  at: (x: number, y: number) => string | undefined,
): PixelPath[] {
  const byFill = new Map<string, string>();
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const fill = at(x, y);
      let end = x + 1;
      while (end < w && at(end, y) === fill) end++;
      if (fill) byFill.set(fill, (byFill.get(fill) ?? '') + `M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return [...byFill].map(([fill, d]) => ({ fill, d }));
}

/** Önbellekli: aynı girdi için aynı dizi (memo'lu bileşenler yeniden hesaplamaz). */
export function cachedPaths<K>(cache: Map<K, PixelPath[]>, key: K, make: () => PixelPath[]) {
  let hit = cache.get(key);
  if (!hit) {
    hit = make();
    cache.set(key, hit);
  }
  return hit;
}
