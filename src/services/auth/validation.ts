export const NICKNAME_MIN = 3;
export const NICKNAME_MAX = 16;
export const PASSWORD_MIN = 6;

export type NicknameProblem = 'too_short' | 'too_long' | 'invalid_chars';

/** Takma ad: 3–16 karakter; harf (Türkçe ve İskandinav dahil), rakam, boşluk, _ ve -. */
export function checkNickname(raw: string): NicknameProblem | null {
  const name = normalizeNickname(raw);
  if (name.length < NICKNAME_MIN) return 'too_short';
  if (name.length > NICKNAME_MAX) return 'too_long';
  if (!/^[\p{L}\p{N} _-]+$/u.test(name)) return 'invalid_chars';
  return null;
}

/** Baştaki/sondaki boşlukları atar, iç boşlukları teke indirir. */
export function normalizeNickname(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Alınmış ad için öneriler: sonuna iki rakam ("Demir Björn" → "Demir Björn42"); 16 karaktere
 * sığması için gerekirse ad kısaltılır. Her öneri checkNickname'den geçer.
 */
export function nicknameSuggestions(
  raw: string,
  count = 3,
  random: () => number = Math.random,
): string[] {
  const base = [...normalizeNickname(raw)]
    .slice(0, NICKNAME_MAX - 2)
    .join('')
    .trimEnd();
  const out: string[] = [];
  for (let i = 0; i < count * 4 && out.length < count; i++) {
    const candidate = base + String(10 + Math.floor(random() * 90));
    if (!checkNickname(candidate) && !out.includes(candidate)) out.push(candidate);
  }
  return out;
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim());
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidPassword(raw: string): boolean {
  return raw.length >= PASSWORD_MIN;
}
