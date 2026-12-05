import { describe, expect, it } from 'vitest';

import { AVATAR_COLORS, AVATAR_FIGURES } from '@/services/auth/identity';

import { AVATAR_ART, AVATAR_SIZE, avatarRects, unknownAvatarChars } from './avatarArt';

describe('piksel avatarlar', () => {
  it('her figür 16×16 ve yalnızca paletteki harfleri kullanır', () => {
    for (const figure of AVATAR_FIGURES) {
      const rows = AVATAR_ART[figure];
      expect(rows.length, figure).toBe(AVATAR_SIZE);
      rows.forEach((row, i) => expect(row.length, `${figure} satır ${i}`).toBe(AVATAR_SIZE));
      expect(unknownAvatarChars(rows), figure).toEqual([]);
    }
  });

  it('her figür ve renk çizilir; eski run avatarları da çizilir', () => {
    for (const figure of AVATAR_FIGURES) {
      for (const color of AVATAR_COLORS) {
        expect(avatarRects(`${figure}:${color}`).length).toBeGreaterThan(10);
      }
    }
    expect(avatarRects('tiwaz:gold')).toEqual(avatarRects('admiral:gold'));
    expect(avatarRects('bozuk')).toEqual(avatarRects('captain:red'));
  });

  it('renk seçimi figürün rengini değiştirir', () => {
    expect(avatarRects('captain:red')).not.toEqual(avatarRects('captain:blue'));
  });
});
