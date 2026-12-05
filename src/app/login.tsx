import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';

import { LoginScreen } from '@/features/arcade/screens/LoginScreen';
import { useHudScores } from '@/features/records/useHudScores';
import { safeNextPath } from '@/services/navigation';
import { useAuthStore } from '@/store/authStore';

/**
 * Giriş. Açılışta hızlı oyun (avatar + ad + dil → OYNA); başarılı giriş → mod menüsü.
 * Paylaşılan oda linkiyle gelindiyse (?next=/room/…) girişten sonra odaya; sosyal girişte de
 * dönüş yolu aynı (bkz. /auth/callback).
 */
export default function Login() {
  const status = useAuthStore((s) => s.status);
  const { next } = useLocalSearchParams<{ next?: string }>();
  const hud = useHudScores(null);
  const target = safeNextPath(next, '/lobby');
  if (status === 'signedIn') return <Redirect href={target as Href} />;
  return (
    <LoginScreen
      hiScore={hud.hi}
      returnPath={target}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      onSuccess={() => router.replace(target as Href)}
    />
  );
}
