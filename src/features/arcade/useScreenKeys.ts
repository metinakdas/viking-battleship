import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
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
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey, focused, enabled]);
}

/** Yazı alanında (input/textarea/contenteditable) basılan tuş: kısayol sayılmaz. */
export function isTypingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true;
}
