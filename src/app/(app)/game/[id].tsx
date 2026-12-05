import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { CenterCard } from '@/features/arcade/screens/FlowScreens';
import { Txt, useLayout } from '@/features/arcade/kit';
import { M } from '@/features/arcade/mobile';
import { A } from '@/features/arcade/theme';
import { HotseatGame, SingleSeatGame } from '@/features/game/GameScreens';
import { t } from '@/i18n';
import { resumeOnlineMatch } from '@/services';
import { getSession } from '@/services/transport/sessions';
import { useAuthStore } from '@/store/authStore';

/** Oyun: yerleştirme → savaş → oyun sonu. Mod (yerel / aynı cihaz / çevrimiçi) taşıyıcıda gizli. */
export default function GameScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const player = useAuthStore((s) => s.player);
  const session = id ? getSession(id) : null;
  const { phone } = useLayout();
  // Bellekte oturum yoksa: gerçek çevrimiçi maçı sunucudan yeniden açmayı dene.
  const [resume, setResume] = useState<'idle' | 'loading' | 'failed'>(() =>
    session ? 'idle' : 'loading',
  );

  useEffect(() => {
    if (session || !id || !player) return;
    let alive = true;
    void resumeOnlineMatch(id, player).then((ok) => {
      if (alive) setResume(ok ? 'idle' : 'failed');
    });
    return () => {
      alive = false;
    };
  }, [id, player, session]);

  if (!session) {
    // Yerel oturumlar sayfa yenilenince kaybolur: lobiye dön.
    if (resume === 'failed' || !player) return <Redirect href="/lobby" />;
    return (
      <CenterCard>
        <Txt size={phone ? M.vt.body : 36} align="center" color={A.textSoft} role="status">
          {t('arcade.login.wait')}
        </Txt>
      </CenterCard>
    );
  }
  if (session.mode === 'hotseat') return <HotseatGame session={session} />;
  return <SingleSeatGame session={session} />;
}
