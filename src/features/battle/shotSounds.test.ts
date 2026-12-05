import { describe, expect, it } from 'vitest';

import { SHOT_IMPACT_DELAY_MS, shotSoundCues } from './shotSounds';

const D = SHOT_IMPACT_DELAY_MS;

describe('shotSoundCues', () => {
  it('kendi atışım: top + ıskada sıçrama, isabette patlama, batışta batma', () => {
    expect(shotSoundCues('me', 'miss')).toEqual([
      { name: 'cannon', delayMs: 0 },
      { name: 'splash', delayMs: D },
    ]);
    expect(shotSoundCues('me', 'hit')).toEqual([
      { name: 'cannon', delayMs: 0 },
      { name: 'hit', delayMs: D },
    ]);
    expect(shotSoundCues('me', 'sunk')).toEqual([
      { name: 'cannon', delayMs: 0 },
      { name: 'sink', delayMs: D },
    ]);
  });

  it('rakibin ıskası sessiz', () => {
    expect(shotSoundCues('them', 'miss')).toEqual([]);
  });

  it('rakibin isabeti ve batırması: yalnızca patlama', () => {
    expect(shotSoundCues('them', 'hit')).toEqual([{ name: 'hit', delayMs: D }]);
    expect(shotSoundCues('them', 'sunk')).toEqual([{ name: 'hit', delayMs: D }]);
  });
});
