import type { AvatarId } from './types';

/**
 * Eski avatar şeması: kalkan üstünde run ("algiz:red"). Kayıtlı eski değerler hâlâ geçerli;
 * çizimde her run bir denizci figürüne eşlenir (bkz. parseAvatar).
 */
export const AVATAR_RUNES = [
  'algiz',
  'tiwaz',
  'othala',
  'fehu',
  'raido',
  'sowilo',
  'ansuz',
  'dagaz',
] as const;

/**
 * Piksel denizci avatarları ("captain:red"). Ad yalnızca küçük harf: veritabanındaki
 * profiles_avatar_format kısıtı (^[a-z]+:[a-z]+$) ile uyumlu. Sıra seçicideki sıradır.
 */
export const AVATAR_FIGURES = [
  'captain',
  'admiral',
  'pirate',
  'sailor',
  'lookout',
  'cook',
  'mermaid',
  'kraken',
  'parrot',
  'skeleton',
  'navigator',
  'gunner',
] as const;

/** Avatar renkleri (figürün şapka/ceket rengi): tema anahtarları değil, avatar paleti. */
export const AVATAR_COLORS = ['red', 'gold', 'blue', 'green', 'iron', 'cream'] as const;

export type AvatarRune = (typeof AVATAR_RUNES)[number];
export type AvatarFigure = (typeof AVATAR_FIGURES)[number];
export type AvatarColor = (typeof AVATAR_COLORS)[number];

type RandomFn = () => number;

function pick<T>(items: readonly T[], random: RandomFn): T {
  return items[Math.floor(random() * items.length)] as T;
}

export function randomAvatar(random: RandomFn = Math.random): AvatarId {
  return `${pick(AVATAR_FIGURES, random)}:${pick(AVATAR_COLORS, random)}`;
}

export function makeAvatar(figure: AvatarFigure, color: AvatarColor): AvatarId {
  return `${figure}:${color}`;
}

/**
 * Avatarı figür + renge ayırır. Eski run avatarları ("tiwaz:gold") aynı sıradaki figüre
 * eşlenir; tanınmayan değer kaptan/kırmızı olur. Bozuk veri hiçbir zaman çizimi bozmaz.
 */
export function parseAvatar(id: string): { figure: AvatarFigure; color: AvatarColor } {
  const [head = '', color = ''] = id.split(':');
  const runeIndex = (AVATAR_RUNES as readonly string[]).indexOf(head);
  const figure = (AVATAR_FIGURES as readonly string[]).includes(head)
    ? (head as AvatarFigure)
    : runeIndex >= 0
      ? AVATAR_FIGURES[runeIndex]!
      : 'captain';
  return {
    figure,
    color: (AVATAR_COLORS as readonly string[]).includes(color) ? (color as AvatarColor) : 'red',
  };
}

const EPITHETS = ['Kızıl', 'Demir', 'Kurt', 'Fırtına', 'Buz', 'Kuzgun', 'Ejder', 'Gök', 'Tunç'];
const NAMES = [
  'Ragnar',
  'Freydís',
  'Björn',
  'Astrid',
  'Leif',
  'Sigrid',
  'Ivar',
  'Gunnhild',
  'Harald',
  'Ingrid',
  'Ulf',
  'Ylva',
];

/** Misafir için öneri takma ad, ör. "Demir Björn". Her zaman doğrulamadan geçer (≤16). */
export function randomNickname(random: RandomFn = Math.random): string {
  return `${pick(EPITHETS, random)} ${pick(NAMES, random)}`;
}

/** Benzersiz kimlik. Hermes/eski tarayıcılarda randomUUID yoksa yedek üretici. */
export function newId(prefix: string): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${uuid}`;
}
