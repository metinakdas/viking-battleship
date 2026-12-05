import { Platform } from 'react-native';

import { useSettingsStore } from '@/store/settingsStore';

/** Titreşim anları: isabet, batış, zafer. */
export type Haptic = 'hit' | 'sink' | 'win';

/** Kısa desenler (ms): titreşim / ara / titreşim ... */
const PATTERN: Record<Haptic, number | number[]> = {
  hit: 35,
  sink: [60, 40, 90],
  win: [80, 60, 80, 60, 160],
};

/**
 * Kısa titreşim (destekleyen tarayıcılarda navigator.vibrate). Ayrı bir titreşim ayarı yok;
 * ses ayarını izler: sessizdeyken ya da efekt seviyesi 0 iken titremez.
 */
export function vibrate(kind: Haptic): void {
  const { muted, sfxVolume } = useSettingsStore.getState();
  if (muted || sfxVolume <= 0) return;
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return;
  if (typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(PATTERN[kind]);
  } catch {
    // Kullanıcı etkileşimi olmadan bazı tarayıcılar reddeder; sessizce geç.
  }
}
