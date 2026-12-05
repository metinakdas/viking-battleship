import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { A } from '@/features/arcade/theme';
import { PxButton, Txt, useBlink, useLayout } from '@/features/arcade/kit';
import { M, MButton } from '@/features/arcade/mobile';
import { BigTitle, CenterCard } from '@/features/arcade/screens/FlowScreens';
import { formatSeconds } from '@/features/game/hooks';
import { t } from '@/i18n';
import { services } from '@/services';
import { MatchmakingCancelled } from '@/services/room/types';
import { useAuthStore } from '@/store/authStore';

/** "Rakip aranıyor": yanıp sönen radar, geçen süre, İptal. */
export default function MatchmakingScreen() {
  const player = useAuthStore((s) => s.player);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  const [failed, setFailed] = useState(false);
  const blink = useBlink(400);
  // Telefon: gerçek css pikseli (tuval yok).
  const { phone } = useLayout();

  useEffect(() => {
    if (!player) return;
    let alive = true;
    services.matchmaking
      .findRandomOpponent(player)
      .then(({ gameId }) => alive && router.replace(`/game/${gameId}`))
      .catch((e) => {
        if (e instanceof MatchmakingCancelled) return;
        console.warn('[matchmaking]', e);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      services.matchmaking.cancel();
    };
  }, [player]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  const dots = '■'.repeat(1 + (Math.floor((now - started) / 500) % 3));
  return (
    <CenterCard chip={t('arcade.modes.online')}>
      <BigTitle>{t('arcade.match.title')}</BigTitle>
      <Txt
        size={phone ? M.vt.body : 34}
        align="center"
        color={failed ? A.red : A.textSoft}
        accessibilityLiveRegion="polite"
      >
        {failed ? t('arcade.match.error') : t('arcade.match.hint')}
      </Txt>
      <Txt
        font="press"
        size={phone ? M.press.title : 28}
        align="center"
        color={blink ? A.yellow : A.orangeSh}
        aria-hidden
      >
        {dots.padEnd(3, ' ')}
      </Txt>
      <Txt size={phone ? M.vt.big : 36} color={A.cyan}>
        {t('arcade.match.elapsed', { time: formatSeconds(Math.floor((now - started) / 1000)) })}
      </Txt>
      {phone ? (
        <MButton
          label={t('arcade.match.cancel').replace(/^(S) /, '$1 ')}
          variant="secondary"
          onPress={() => router.replace('/lobby')}
          style={{ alignSelf: 'stretch' }}
        />
      ) : (
        <PxButton
          label={t('arcade.match.cancel')}
          variant="secondary"
          onPress={() => router.replace('/lobby')}
          style={{ alignSelf: 'stretch' }}
        />
      )}
    </CenterCard>
  );
}
