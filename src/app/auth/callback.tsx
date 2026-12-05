import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';

import { AuthCallbackScreen } from '@/features/arcade/screens/LoginScreen';
import { safeNextPath } from '@/services/navigation';
import { useAuthStore } from '@/store/authStore';

/** Sağlayıcı hatayla döndüyse (ör. kullanıcı izni reddetti) adreste error/error_description olur. */
function oauthErrorInUrl(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const { search, hash } = window.location;
  return /[?&#](error|error_code|error_description)=/.test(`${search}${hash}`);
}

/**
 * Sosyal giriş dönüşü (Google, X, GitHub). Supabase istemcisi adresteki oturumu açılışta alır
 * (detectSessionInUrl); kök düzen oturum hazır olunca bu ekranı çizer. Girişliyse dönüş yoluna
 * (varsayılan mod menüsü), değilse hata ve girişe dönüş düğmesi.
 */
export default function AuthCallback() {
  const status = useAuthStore((s) => s.status);
  const { next } = useLocalSearchParams<{ next?: string }>();
  const [urlError] = useState(oauthErrorInUrl);
  const target = safeNextPath(next, '/lobby');
  if (status === 'signedIn') return <Redirect href={target as Href} />;
  return (
    <AuthCallbackScreen
      failed={urlError || status === 'signedOut'}
      onBack={() =>
        router.replace({ pathname: '/login', params: target === '/lobby' ? {} : { next: target } })
      }
    />
  );
}
