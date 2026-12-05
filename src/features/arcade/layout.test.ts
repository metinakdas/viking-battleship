import { describe, expect, it } from 'vitest';

import { stageLayout } from './layout';

const touch = (landscape: boolean) => ({ coarse: true, landscape });
const mouse = { coarse: false, landscape: true };

describe('stageLayout', () => {
  it('masaüstü ve tablet tuvalde kalır (telefon kipi yok)', () => {
    for (const [w, h] of [
      [1920, 1080],
      [1366, 768],
      [1024, 768],
    ] as const) {
      const l = stageLayout(w, h, mouse);
      expect(l).toMatchObject({ phone: false, rotate: false, portrait: false, W: 1920 });
    }
    expect(stageLayout(768, 1024, touch(false))).toMatchObject({
      phone: false,
      portrait: true,
      W: 720,
      H: 1280,
      k: 0.8,
    });
    expect(stageLayout(1024, 768, touch(true))).toMatchObject({ phone: false, portrait: false });
  });

  it('kısa kenarı ≤600 olan dikey pencere telefon kipidir', () => {
    expect(stageLayout(390, 844, touch(false))).toMatchObject({ phone: true, rotate: false });
    expect(stageLayout(360, 740, touch(false))).toMatchObject({ phone: true, portrait: true });
    // Dar masaüstü penceresi de telefon düzenini alır.
    expect(stageLayout(500, 900, mouse)).toMatchObject({ phone: true, rotate: false });
  });

  it('yan tutulan telefonda dik tut uyarısı; kısa masaüstü penceresinde değil', () => {
    expect(stageLayout(844, 390, touch(true))).toMatchObject({ phone: true, rotate: true });
    expect(stageLayout(1280, 590, mouse)).toMatchObject({ phone: false, rotate: false });
  });

  it('klavye pencereyi kısaltınca yerleşim yataya dönmez', () => {
    const l = stageLayout(390, 360, touch(false));
    expect(l).toMatchObject({ phone: true, rotate: false, portrait: true });
  });
});
