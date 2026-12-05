import { memo } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AVATAR_SIZE, avatarRects } from './avatarArt';
import { rectsToPaths, type PixelPath } from './pixelPaths';

/** Avatar renk başına tek yol (aynı görüntü, çok daha az SVG düğümü). */
const pathCache = new WeakMap<object, PixelPath[]>();
function avatarPaths(avatar: string): PixelPath[] {
  const rects = avatarRects(avatar);
  let hit = pathCache.get(rects);
  if (!hit) {
    hit = rectsToPaths(
      AVATAR_SIZE,
      AVATAR_SIZE,
      rects.map(([x, y, w, fill]) => [x, y, w, 1, fill] as const),
    );
    pathCache.set(rects, hit);
  }
  return hit;
}

/** Avatar karosunun deniz zemini (gece ve gündüz aynı: figürler koyu zeminde okunur). */
const TILE_BG = '#1d3a6e';

/**
 * Piksel denizci avatarı ("captain:red"; eski "algiz:red" değerleri de çizilir). Uzak resim
 * yüklenmez (CSP img-src yalnızca kendi kaynağımız): sağlayıcı (Google, GitHub) fotoğrafları
 * hiçbir zaman gösterilmez.
 */
export const PixelAvatar = memo(function PixelAvatar({
  avatar,
  size,
  tile = true,
  style,
}: {
  avatar: string;
  /** Kenar uzunluğu (px); 16'nın katı olunca pikseller en keskin. */
  size: number;
  /** Arkada deniz karosu (çerçeve içinde kullanılırken). */
  tile?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ width: size, height: size }, tile && { backgroundColor: TILE_BG }, style]}>
      <Svg
        width={size}
        height={size}
        viewBox={`0 0 ${AVATAR_SIZE} ${AVATAR_SIZE}`}
        // Tiplerde yok ama web'de DOM'a geçer: pikseller arasında bulanık çizgi oluşmaz.
        {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
        aria-hidden
      >
        {avatarPaths(avatar).map(({ fill, d }) => (
          <Path key={fill} d={d} fill={fill} />
        ))}
      </Svg>
    </View>
  );
});
