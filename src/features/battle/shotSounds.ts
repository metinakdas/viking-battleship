import type { ShotResult } from '@/game';

/** Sesi istenen efektlerin adları (services/sound.ts'deki SoundName'in atışla ilgili kısmı). */
export type ShotSoundName = 'cannon' | 'splash' | 'hit' | 'sink';

export type ShotSoundCue = { readonly name: ShotSoundName; readonly delayMs: number };

/** Gülle uçuşu: ızgaradaki isabet/ıska efektiyle aynı anda çalsın diye (~0.38 sn). */
export const SHOT_IMPACT_DELAY_MS = 380;

/**
 * Bir atış için hangi sesler çalınacak:
 * - Kendi atışım: top sesi, gülle düşünce ıska → sıçrama, isabet → patlama, batış → batma.
 * - Rakibin atışı: ıska sessiz (top/sıçrama yok); isabet ya da batışta yalnızca patlama.
 */
export function shotSoundCues(actor: 'me' | 'them', result: ShotResult): ShotSoundCue[] {
  if (actor === 'them')
    return result === 'miss' ? [] : [{ name: 'hit', delayMs: SHOT_IMPACT_DELAY_MS }];
  const impact: ShotSoundName = result === 'miss' ? 'splash' : result === 'sunk' ? 'sink' : 'hit';
  return [
    { name: 'cannon', delayMs: 0 },
    { name: impact, delayMs: SHOT_IMPACT_DELAY_MS },
  ];
}
