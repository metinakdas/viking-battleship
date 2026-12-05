import { useEffect, useState } from 'react';

import { services } from '@/services';
import { checkNickname, nicknameSuggestions, normalizeNickname } from '@/services/auth';

type Result = { key: string; taken: boolean; suggestion: string | null };

const keyOf = (name: string) => normalizeNickname(name).toLocaleLowerCase('tr');

/** Alınmış ad için boşta bir öneri (en çok 3 deneme; bulunamazsa null). */
async function findSuggestion(name: string): Promise<string | null> {
  for (const candidate of nicknameSuggestions(name)) {
    try {
      if (await services.auth.isNameAvailable(candidate)) return candidate;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Hızlı oyun adı yazılırken "bu ad oyunda kullanımda mı?" denetimi: yazma durduktan ~300 ms sonra
 * sunucuya (sahte modda cihazdaki listeye) sorulur. Alınmışsa boşta bir öneri de bulunur.
 * Sonuç ada bağlıdır: ad değişince eski sonuç kendiliğinden geçersizdir (efektte setState yok).
 * Ağ hatasında mesaj gösterilmez; asıl karar OYNA'da sunucudadır.
 */
export function useNameCheck(raw: string, enabled = true) {
  const name = normalizeNickname(raw);
  const key = keyOf(name);
  const valid = enabled && !checkNickname(name);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const free = await services.auth.isNameAvailable(name);
          const suggestion = free ? null : await findSuggestion(name);
          if (alive) setResult({ key, taken: !free, suggestion });
        } catch {
          // Ağ hatası: sessiz.
        }
      })();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [name, key, valid]);

  const current = valid && result?.key === key ? result : null;
  return {
    taken: current?.taken ?? false,
    suggestion: current?.suggestion ?? null,
    /** OYNA'da sunucu adı reddetti (yarış): mesajı göster, öneriyi bul. */
    markTaken(takenName: string) {
      const k = keyOf(takenName);
      setResult({ key: k, taken: true, suggestion: null });
      void findSuggestion(takenName).then((suggestion) =>
        setResult((r) => (r?.key === k ? { ...r, suggestion } : r)),
      );
    },
  };
}
