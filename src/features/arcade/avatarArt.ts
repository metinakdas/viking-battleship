import { parseAvatar, type AvatarColor, type AvatarFigure } from '@/services/auth/identity';
import type { AvatarId } from '@/services/auth/types';

/**
 * Piksel denizci avatarları (16×16). Her satır bir piksel sırası; her harf paletten bir renk,
 * '.' boş. 'P' ve 'p' avatarın seçilen rengidir (şapka, ceket, gövde...). Çizim: PixelAvatar.
 */
export const AVATAR_SIZE = 16;

/** Sabit renkler (tasarımın piksel sanatıyla aynı tonlar). */
const FIXED: Record<string, string> = {
  k: '#1a1030', // dış çizgi, göz
  s: '#f2c29b', // ten
  S: '#c98e6b', // ten gölgesi
  w: '#f3ead0', // beyaz / kemik
  W: '#b9ab88', // gri / kemik gölgesi
  y: '#ffd23f', // altın
  Y: '#c9962a', // koyu altın
  b: '#5a3418', // koyu kahve (sakal, bıyık)
  B: '#a8642c', // tahta
  r: '#ff4f6a', // kırmızı (ağız, mendil)
  c: '#4fe3ff', // camgöbeği
  C: '#1f8fa8', // koyu camgöbeği
  n: '#25306b', // lacivert
  o: '#ff9a3c', // turuncu (saç)
  M: '#3a3f52', // gülle
  m: '#8a94a6', // gülle parlaması
};

/** Seçilebilir renkler: [ana ton, gölge]. */
export const AVATAR_TINTS: Record<AvatarColor, readonly [string, string]> = {
  red: ['#e8424f', '#9c2232'],
  gold: ['#ffc12e', '#b07a12'],
  blue: ['#3f7cff', '#1f3f9c'],
  green: ['#2fbf6a', '#17703c'],
  iron: ['#8a94a6', '#4b5262'],
  cream: ['#f3ead0', '#b9ab88'],
};

export const AVATAR_ART: Record<AvatarFigure, readonly string[]> = {
  // Kaptan: beyaz kasket, altın arma, sakal, apoletli ceket.
  captain: [
    '................',
    '....kkkkkkkk....',
    '...kwwwwwwwwk...',
    '..kwwwwyywwwwk..',
    '..kPPPPPPPPPPk..',
    '.kkkkkkkkkkkkkk.',
    '...kssssssssk...',
    '...ksksssskskk..',
    '...kssssSsssk...',
    '...kbbsrrsbbk...',
    '....kbbbbbbk....',
    '..kPPPwyywPPPk..',
    '.kyPPPPPPPPPPyk.',
    '.kPPPPyPPyPPPPk.',
    '.kPPPPPPPPPPPPk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Amiral: lacivert iki köşeli şapka, beyaz bukleler ve bıyık, madalya.
  admiral: [
    '................',
    '......kkkk......',
    '....kknnnnkk....',
    '..kknnnyynnnkk..',
    '.knnnnnnnnnnnnk.',
    '.kkyyyyyyyyyykk.',
    '..kwsssssssswk..',
    '..kwskssssskwk..',
    '..kwssssSssswk..',
    '..kwsswwwwsswk..',
    '....kssrrssk....',
    '..kPPPPwwPPPPk..',
    '.kyyPPPwwPPPyyk.',
    '.kyPPPPwwPPPPyk.',
    '.kPPPPPyrPPPPPk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Korsan: bandana, göz bandı, sakal, çizgili gömlek.
  pirate: [
    '................',
    '....kkkkkkkk....',
    '...kPPPPPPPPk...',
    '..kPPwPPPPPPPk..',
    '..kPPPPPPPPPPkPk',
    '...kssssssssk.pk',
    '...kskkssssskk..',
    '...kkkkssskskk..',
    '...kssssSsssk...',
    '...kbbsrrsbbk...',
    '....kbbbbbbk....',
    '..k.kbbbbbbk.k..',
    '..kwwwkbbkwwwk..',
    '.kPPPPPPPPPPPPk.',
    '.kwwwwwwwwwwwwk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Tayfa: beyaz denizci şapkası, lacivert yaka, kırmızı mendil.
  sailor: [
    '................',
    '................',
    '....kkkkkkkk....',
    '...kwwwwwwwwk...',
    '..kwwwwwwwwwwk..',
    '..kPPPPPPPPPPk..',
    '...kssssssssk...',
    '...ksksssskskk..',
    '...kssssSsssk...',
    '...ksssrrsssk...',
    '....kssssssk....',
    '..knnnnrrnnnnk..',
    '.knwwnnrrnnwwnk.',
    '.kwwwwwrrwwwwwk.',
    '.kwwwwwwwwwwwwk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Gözcü: bere, gözünde pirinç dürbün.
  lookout: [
    '................',
    '.....kkkkkk.....',
    '....kPPPPPPk....',
    '...kPPPPPPPPk...',
    '...kppppppppk...',
    '...kssssssssk...',
    '...kssskkkkkkkk.',
    '...kskkyyyyYyyk.',
    '...ksskyyyyYyyk.',
    '...kssskkkkkkkk.',
    '....ksrrsssk....',
    '..kPPPPPPPPPPk..',
    '.kPPPPPPPPPPPPk.',
    '.kPPPpPPPPpPPPk.',
    '.kPPPPPPPPPPPPk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Aşçı: uzun beyaz şapka, kalın bıyık, önlük.
  cook: [
    '....kkkkkkkk....',
    '...kwwwwwwwwk...',
    '..kwwwwwwwwwwk..',
    '..kwwwwwwwwwwk..',
    '...kwwwwwwwwk...',
    '...kWWWWWWWWk...',
    '...kssssssssk...',
    '...ksksssskskk..',
    '...kssssSsssk...',
    '...kbbbbbbbbk...',
    '....kssrrssk....',
    '..kwwwwPPwwwwk..',
    '.kwwwwwPPwwwwwk.',
    '.kwwwwwwwwwwwwk.',
    '.kwwwwWwwWwwwwk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Deniz kızı: turuncu uzun saç, deniz yıldızı toka, deniz kabuğu, camgöbeği kuyruk.
  mermaid: [
    '................',
    '.....kkkkkk.....',
    '....kookooook...',
    '...kooooooooook.',
    '..kooyoooooooko.',
    '..kossssssssok..',
    '..koskssssksok..',
    '..kossssSsssok..',
    '..kosssrrsssok..',
    '..koossssssook..',
    '..kooookssoook..',
    '..kosPPssPPsok..',
    '..kosppssppsok..',
    '...kccccccccc...',
    '...kcCcCcCcCk...',
    '...kkkkkkkkkk...',
  ],
  // Kraken: iri gözler, kıvrık dokunaçlar.
  kraken: [
    '................',
    '.....kkkkkk.....',
    '....kPPPPPPk....',
    '...kPPPPPPPPk...',
    '..kPPpPPPPpPPk..',
    '..kPPPPPPPPPPk..',
    '..kPwwPPPPwwPk..',
    '..kPwkPPPPwkPk..',
    '..kPPPPPPPPPPk..',
    '..kPPPPkkPPPPk..',
    '.kPpPPPPPPPPpPk.',
    'kPPkPPkPPkPPkPPk',
    'kPk.kPk..kPk.kPk',
    '.kPk.kPkkPk.kPk.',
    '..kk..kkkk..kk..',
    '................',
  ],
  // Papağan: altın gaga, kanatta altın tüyler, tünekte.
  parrot: [
    '................',
    '......kkkk......',
    '.....kPPPPk.....',
    '....kPPPPPPk....',
    '...kPPwwPPPPk...',
    '...kPPwkPPPPk...',
    '..kyyyPPPPPPk...',
    '.kyyYkPPPPPPk...',
    '.kyYk.kPPPPPPk..',
    '..kk..kPPyyPPk..',
    '......kPyyyyPk..',
    '......kPPyyPPk..',
    '.......kPPPPk...',
    '..kBBBBBBBBBBBk.',
    '...kkkkkPPkkkk..',
    '........kPk.....',
  ],
  // İskelet korsan: üç köşeli şapka, kafatası, kaburgalar.
  skeleton: [
    '................',
    '..kk........kk..',
    '..kPkkkkkkkkPk..',
    '..kPPPPwwPPPPk..',
    '...kPPPPPPPPk...',
    '..kkkkkkkkkkkk..',
    '...kwwwwwwwwk...',
    '...kwkkwwkkwk...',
    '...kwkkwwkkwk...',
    '...kwwwkkwwwk...',
    '....kwwwwwwk....',
    '....kwkwkwkk....',
    '.....kwwwwk.....',
    '..kWkWkWWkWkWk..',
    '.kWkWkWWWWkWkWk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Rotacı: siperlikli kasket, gözlük, elinde pusula.
  navigator: [
    '................',
    '....kkkkkkkk....',
    '...kPPPPPPPPk...',
    '..kPPPPPPPPPPk..',
    '..kkkkkkkkkkkkk.',
    '...kssssssssk...',
    '...kcckkcckkk...',
    '...kssssSsssk...',
    '...ksssrrsssk...',
    '....kssssssk....',
    '..kPPPPPPPPPPk..',
    '.kPPPPkkkkPPPPk.',
    '.kPPPkyyyykPPPk.',
    '.kPPPkyrwykPPPk.',
    '.kPPPPkkkkPPPPk.',
    '.kkkkkkkkkkkkkk.',
  ],
  // Topçu: kafa bandı, gür bıyık, iki eliyle tuttuğu gülle.
  gunner: [
    '................',
    '................',
    '.....kkkkkk.....',
    '....kssssssk....',
    '...kPPPPPPPPk...',
    '...kssssssssk...',
    '...ksksssskskk..',
    '...kssssSsssk...',
    '..kbbbbbbbbbbk..',
    '...ksssrrsssk...',
    '....kssssssk....',
    '..kPPPkkkkPPPk..',
    '.kPPPkMmMMkPPPk.',
    '.kPPskMMMMksPPk.',
    '.kPPPkMMMMkPPPk.',
    '.kkkkkkkkkkkkkk.',
  ],
};

export type AvatarRect = readonly [x: number, y: number, w: number, fill: string];

const cache = new Map<string, readonly AvatarRect[]>();

/**
 * Avatarın kareleri: aynı renkli yan yana pikseller tek dikdörtgen olur (az SVG öğesi, hızlı
 * çizim). Sonuç önbellekte tutulur; aynı avatar ikinci kez hesaplanmaz.
 */
export function avatarRects(id: AvatarId | string): readonly AvatarRect[] {
  const { figure, color } = parseAvatar(id);
  const key = figure + ':' + color;
  const hit = cache.get(key);
  if (hit) return hit;
  const [tint, shade] = AVATAR_TINTS[color];
  const fillOf = (ch: string) => (ch === 'P' ? tint : ch === 'p' ? shade : FIXED[ch]);
  const rects: AvatarRect[] = [];
  AVATAR_ART[figure].forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x]!;
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      const fill = ch === '.' ? undefined : fillOf(ch);
      if (fill) rects.push([x, y, end - x, fill]);
      x = end;
    }
  });
  cache.set(key, rects);
  return rects;
}

/** Palette dışı harf kullanılmış mı (test için). */
export function unknownAvatarChars(rows: readonly string[]): string[] {
  const known = new Set([...Object.keys(FIXED), 'P', 'p', '.']);
  return [...new Set(rows.join('').split(''))].filter((ch) => !known.has(ch));
}
