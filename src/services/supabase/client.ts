import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

/**
 * Supabase istemcisi. Ortam değişkenleri yoksa null: uygulama sahte (cihazda) servislerle çalışır.
 * Değişkenler .env dosyasından gelir (bkz. .env.example); EXPO_PUBLIC_ önekli oldukları için
 * pakete gömülürler, bu yüzden buraya yalnızca herkese açık (publishable) anahtar konur.
 */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

function create(): SupabaseClient | null {
  if (!url || !key) return null;
  const client = createClient(url, key, {
    auth: {
      // Web'de localStorage, telefonda cihaz deposu.
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Telefonda okunacak bir adres yok; web'de e-posta onay bağlantısı oturumu adresten alır.
      detectSessionInUrl: Platform.OS === 'web',
    },
  });
  if (Platform.OS !== 'web') {
    // Uygulama arka plandayken jeton yenileme durur, öne gelince sürer.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    });
  }
  return client;
}

export const supabase = create();

export const isOnlineBackend = supabase !== null;
