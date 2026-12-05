import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import {
  AVATAR_FIGURES,
  makeAvatar,
  parseAvatar,
  randomAvatar,
  randomNickname,
  type AvatarColor,
  type AvatarFigure,
} from '@/services/auth/identity';
import type { AvatarId } from '@/services/auth/types';

type QuickPlayState = {
  /** Hızlı oyun takma adı (yazıldıkça saklanır; dönen oyuncu yalnızca OYNA'ya basar). */
  nickname: string;
  /** Seçili avatar, "figür:renk". */
  avatar: AvatarId;
  setNickname(nickname: string): void;
  /** Figürler arasında ileri (+1) / geri (-1); renk korunur. */
  stepFigure(delta: number): void;
  setColor(color: AvatarColor): void;
  /** Zar: rastgele figür ve renk (aynısı gelmez). */
  shuffle(): void;
};

function cycle<T>(items: readonly T[], current: T, delta: number): T {
  const i = items.indexOf(current);
  return items[(((i + delta) % items.length) + items.length) % items.length] as T;
}

/**
 * Hızlı oyun girişinin seçimleri: cihazda saklanır, dil değişince ekran yeniden kurulsa da
 * (Rekey) kaybolmaz. Dil seçimi ayrıca ayarlar deposunda.
 */
export const useQuickPlayStore = create<QuickPlayState>()(
  persist(
    (set, get) => ({
      nickname: randomNickname(),
      avatar: randomAvatar(),
      setNickname: (nickname) => set({ nickname }),
      stepFigure: (delta) => {
        const { figure, color } = parseAvatar(get().avatar);
        set({ avatar: makeAvatar(cycle<AvatarFigure>(AVATAR_FIGURES, figure, delta), color) });
      },
      setColor: (color) => set({ avatar: makeAvatar(parseAvatar(get().avatar).figure, color) }),
      shuffle: () => {
        const current = get().avatar;
        let next = randomAvatar();
        while (next === current) next = randomAvatar();
        set({ avatar: next });
      },
    }),
    {
      name: 'prefs.quickPlay',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ nickname: s.nickname, avatar: s.avatar }),
      // Bozuk/eski kayıt: avatar geçerli biçime getirilir, ad metin değilse öneri kalır.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<QuickPlayState>;
        const parsed = typeof p.avatar === 'string' ? parseAvatar(p.avatar) : null;
        return {
          ...current,
          nickname: typeof p.nickname === 'string' ? p.nickname.slice(0, 16) : current.nickname,
          avatar: parsed ? makeAvatar(parsed.figure, parsed.color) : current.avatar,
        };
      },
    },
  ),
);
