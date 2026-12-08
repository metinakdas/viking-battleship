import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Web klavye kısayolları, YALNIZCA ekran odaktayken. Yığındaki önceki ekranlar (kapak, mod
 * menüsü...) gizlenir ama bağlı kalır; doğrudan window'a dinleyici ekleyen gizli bir ekran,
 * önündeki ekranda basılan tuşları da yakalar (ör. yerleştirmede bir harfe basınca kapağın
 * "herhangi bir tuş" dinleyicisi lobiye atıyordu). Ekran tuşları bu kancayla dinlemeli.
 */
export function useScreenKeys(onKey: (e: KeyboardEvent) => void, enabled = true) {
  const focused = useIsFocused();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (!focused || !enabled) return;
    // Açık pencere varken tuşlar arkadaki ekrana gitmez (ör. ayarlarda ok tuşu menüyü gezmesin).
    const handler = (e: KeyboardEvent) => {
      if (modalLayers.length === 0) onKey(e);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onKey, focused, enabled]);
}

/** Açık pencereler (en üstteki sonda). */
const modalLayers: object[] = [];

/**
 * Pencere açıkken: ekran kısayollarını durdurur; `onEscape` verilirse en üstteki pencere Esc ile
 * kapanır (React Native Modal kullanan alt pencere Esc'yi kendisi ele alır, vermez).
 */
export function useModalLayer(onEscape?: () => void) {
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const token = {};
    modalLayers.push(token);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !escape.current || modalLayers.at(-1) !== token) return;
      e.preventDefault();
      e.stopPropagation();
      escape.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const i = modalLayers.indexOf(token);
      if (i >= 0) modalLayers.splice(i, 1);
    };
  }, []);
}

/** Yazı alanında (input/textarea/contenteditable) basılan tuş: kısayol sayılmaz. */
export function isTypingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true;
}
