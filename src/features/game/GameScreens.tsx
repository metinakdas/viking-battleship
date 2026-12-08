import { router, usePathname } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { ConfirmModal } from '@/features/arcade/chrome';
import { Txt, useLayout } from '@/features/arcade/kit';
import { M } from '@/features/arcade/mobile';
import { PxChat } from '@/features/arcade/PxChat';
import { BattleScreen } from '@/features/arcade/screens/BattleScreen';
import {
  GameOverScreen,
  HandoffScreen,
  WaitingScreen,
} from '@/features/arcade/screens/FlowScreens';
import { PlacementScreen } from '@/features/arcade/screens/PlacementScreen';
import { A, themed } from '@/features/arcade/theme';
import { arcadeScore, leaderboard } from '@/features/records/score';
import { goldDelta } from '@/features/shop/catalog';
import { shotStats, type Seat } from '@/game';
import { t, upperLocale } from '@/i18n';
import { endSession, type GameSession } from '@/services/transport/sessions';
import type { GameSnapshot, GameTransport } from '@/services/transport/types';
import { useRecordsStore } from '@/store/recordsStore';
import { useWalletStore } from '@/store/walletStore';

import { formatSeconds, useCountdown, useGameSnapshot } from './hooks';

/** Tasarımdaki mod etiketi: "TEK OYUNCU · CPU". */
export function arcadeModeLabel(session: GameSession): string {
  if (session.mode === 'ai') return t('arcade.modes.ai');
  return session.mode === 'hotseat' ? t('arcade.modes.hotseat') : t('arcade.modes.online');
}

const up = (s: string) => s.toLocaleUpperCase(upperLocale());

/**
 * Biten oyunu kaydeder (rekor tablosu, kaptan kartı). Kimlik oyunun izinden türetilir: aynı oyun iki
 * kez yazılmaz (Strict Mode, yeniden render), rövanş yeni kayıt olur.
 */
function useGameResult(session: GameSession, snapshot: GameSnapshot, opponentName: string) {
  const add = useRecordsStore((s) => s.add);
  const reward = useWalletStore((s) => s.reward);
  const records = useRecordsStore((s) => s.records);
  const { view, me } = snapshot;
  const finished = view.phase === 'finished';
  const stats = shotStats(view.opponent.incoming);
  const won = view.winner === view.mySeat;
  const score = arcadeScore({ won, shots: stats.shots, hits: stats.hits });
  const gold = goldDelta({
    won,
    mode: session.mode,
    level: session.mode === 'ai' ? session.level : undefined,
  });
  const id = resultId(session, snapshot);

  useEffect(() => {
    if (!finished) return;
    add({
      id,
      at: Date.now(),
      playerId: me.id,
      playerName: me.displayName,
      mode: session.mode,
      opponentName,
      won,
      shots: stats.shots,
      hits: stats.hits,
      turns: Math.ceil(view.turnNumber / 2),
      score,
    });
    // Altın: zaferde ödül, yenilgide ceza (aynı maç bir kez).
    reward(me.id, id, gold);
  }, [
    reward,
    gold,
    finished,
    add,
    id,
    me.id,
    me.displayName,
    session.mode,
    opponentName,
    won,
    stats.shots,
    stats.hits,
    view.turnNumber,
    score,
  ]);

  // Bu oyun tabloda birinci mi? (kendi kaydı hariç en yüksek skordan büyükse)
  const others = records.filter((r) => r.id !== id);
  const top = leaderboard(others, 1)[0]?.score ?? 0;
  return { score, newHigh: finished && score > top, gold };
}

/**
 * Maç kaydının kimliği (aynı maç iki kez yazılmasın). Çevrimiçide her maç (rövanş dahil) ayrı
 * oturumdur: kimlik maçın kendisi. Yerelde rövanş aynı oturumda oynanır: kimlik oyunun izinden
 * türetilir (teslim olmak izi değiştirmez: çıkışta yazılan yenilgiyle aynı kimlik).
 */
function resultId(session: GameSession, { view }: GameSnapshot): string {
  return session.mode === 'online'
    ? session.id
    : `${session.id}:${view.turnNumber}:${view.me.incoming.length}:${view.opponent.incoming.length}`;
}

function toLobby(session: GameSession) {
  endSession(session.id);
  router.replace('/lobby');
}

/**
 * Süren maçtan her çıkış yolu (uygulamadaki ◀, tarayıcı/Android geri, sayfayı yenileme/kapatma)
 * önce onay ister ve onaylanınca teslim sayılır. Onay penceresi uygulama dışından gelen geri
 * hareketinde açılır; uygulama içindeki düğmeler kendi onaylarından sonra `exit` çağırır.
 */
function useExitGuard(active: boolean, leave: () => void) {
  const [asking, setAsking] = useState(false);
  const [exiting, setExiting] = useState(false);
  const done = useRef(false);
  const guarding = active && !exiting;
  const pathname = usePathname();
  // Uygulama içi geri (Android geri, yığından çıkarma).
  usePreventRemove(guarding, () => setAsking(true));

  // Web: tarayıcı geri tuşu yönlendiricinin engeline takılmıyor. Geçmişe aynı adresle bir nöbetçi
  // kayıt eklenir; geri tuşu onu tüketince yeniden eklenir ve onay sorulur.
  useEffect(() => {
    if (!onWeb()) return;
    if (!guarding) {
      // Maç bitti (çıkış değil): nöbetçi kayıt sessizce geri alınır, geçmişte fazladan kalmasın.
      if (!exiting && isSentinel()) history.back();
      return;
    }
    // Yönlendirici adres çubuğunu ekran açıldıktan sonra günceller (ör. odadan replace ile
    // gelince): nöbetçi, adres bu ekranınki olduktan sonra eklenmeli, yoksa üzerine yazılır.
    let tries = 0;
    const place = () => {
      if (isSentinel()) return;
      if (window.location.pathname !== pathname && tries++ < 30) {
        timer = setTimeout(place, 100);
        return;
      }
      pushSentinel();
    };
    let timer = setTimeout(place, 0);
    const onPop = () => {
      if (isSentinel() || window.location.pathname !== pathname) return;
      pushSentinel();
      setAsking(true);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
    };
  }, [guarding, exiting, pathname]);

  // Önce engel kalkar (yeniden render), sonra yönlendirme yapılır. Web'de önce nöbetçi kayıt
  // geri alınır (yoksa lobiden geri gelince biten maçın adresi açılırdı).
  useEffect(() => {
    if (!exiting || done.current) return;
    done.current = true;
    if (onWeb() && isSentinel()) {
      const go = () => {
        window.removeEventListener('popstate', go);
        leave();
      };
      window.addEventListener('popstate', go);
      history.back();
      return;
    }
    leave();
  }, [exiting, leave]);

  // Web: yenileme / sekme kapatma için tarayıcının kendi "Siteden ayrıl?" onayı.
  useEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [active]);

  const exit = () => {
    setAsking(false);
    setExiting(true);
  };
  const modal = asking ? (
    <ConfirmModal
      title={t('arcade.nav.leaveTitle')}
      message={t('arcade.nav.leaveMessage')}
      confirm={t('arcade.nav.leaveConfirm')}
      onConfirm={exit}
      onCancel={() => setAsking(false)}
    />
  ) : null;
  return { exit, ask: () => setAsking(true), modal };
}

const SENTINEL = 'amiralExitGuard';
const onWeb = () => Platform.OS === 'web' && typeof window !== 'undefined';
const isSentinel = () =>
  (window.history.state as Record<string, unknown> | null)?.[SENTINEL] === true;
/** Yönlendiricinin geçmiş kaydını (kimliğini) koruyarak aynı adresle yeni kayıt. */
const pushSentinel = () =>
  window.history.pushState(
    { ...(window.history.state as object | null), [SENTINEL]: true },
    '',
    window.location.href,
  );

/** Bilgisayara karşı ve çevrimiçi: tek koltuk, tek taşıyıcı. */
export function SingleSeatGame({
  session,
}: {
  session: Extract<GameSession, { mode: 'ai' | 'online' }>;
}) {
  const transport: GameTransport = session.transport;
  const snapshot = useGameSnapshot(transport);
  const { view } = snapshot;
  const label = arcadeModeLabel(session);
  const online = session.mode === 'online';
  const opponentName = session.mode === 'ai' ? 'CPU' : up(snapshot.opponent.displayName);
  const result = useGameResult(session, snapshot, opponentName);
  const rematch = snapshot.rematch;
  const forfeitLoss = useForfeitLoss(session, snapshot, opponentName);

  // Savaşta her mod, çevrimiçide yerleştirme de: çıkmak teslim olmak demek.
  const stakes = view.phase === 'battle' || (online && view.phase === 'placement');
  const guard = useExitGuard(stakes && !rematch?.gameId, () => {
    if (stakes) {
      transport.send({ type: 'forfeit', reason: 'resign' });
      // Ekran sonucu göstermeden kapanır (çevrimiçide sonuç sunucudan sonra gelir): yenilgiyi
      // ve altın cezasını şimdi yaz.
      forfeitLoss();
    }
    toLobby(session);
  });

  // Gerçek çevrimiçi rövanş: iki taraf da isteyince sunucu yeni maç açar; o maça geç.
  useEffect(() => {
    if (!rematch?.gameId) return;
    endSession(session.id);
    router.replace(`/game/${rematch.gameId}`);
  }, [rematch?.gameId, session.id]);

  if (view.phase === 'placement' && !view.me.ready) {
    // Bilgisayara karşı yerleştirmede kaybedilecek bir şey yok: onaysız çık.
    const back = online ? guard.ask : guard.exit;
    return (
      <>
        <PlacementScreen
          modeLabel={label}
          onModePress={back}
          onBack={back}
          opponentName={opponentName}
          opponentReady={view.opponent.ready}
          onReady={(fleet) => transport.send({ type: 'placeFleet', fleet })}
        />
        {guard.modal}
      </>
    );
  }
  if (view.phase === 'placement') {
    return (
      <>
        <WaitingScreen
          opponentName={opponentName}
          modeLabel={label}
          onLeave={online ? guard.ask : guard.exit}
        />
        {guard.modal}
      </>
    );
  }
  if (view.phase === 'finished') {
    return (
      <GameOverScreen
        snapshot={snapshot}
        opponentName={opponentName}
        score={result.score}
        newHigh={result.newHigh}
        gold={result.gold}
        onRematch={
          rematch?.requestedBy === 'me' ? undefined : () => transport.send({ type: 'rematch' })
        }
        rematchLabel={
          rematch?.requestedBy === 'opponent' ? t('arcade.over.rematchOffered') : undefined
        }
        notice={rematch?.requestedBy === 'me' ? t('arcade.over.rematchWaiting') : undefined}
        onLobby={() => toLobby(session)}
      />
    );
  }
  return (
    <>
      <BattleScreen
        snapshot={snapshot}
        onFire={(at) => transport.send({ type: 'fire', at })}
        onResign={() => transport.send({ type: 'forfeit', reason: 'resign' })}
        // BattleScreen kendi onayını sorar; onaydan sonra engelsiz çık.
        onLeave={guard.exit}
        notice={online ? <ConnectionNotice session={session} snapshot={snapshot} /> : undefined}
        chat={
          online ? (
            <PxChat
              channel={session.channel}
              me={snapshot.me}
              opponent={snapshot.opponent}
              compact
            />
          ) : undefined
        }
      />
      {guard.modal}
    </>
  );
}

/**
 * Süren maçtan çıkan oyuncunun yenilgisi ve altın cezası, oyun sonu ekranı görünmeden yazılır.
 * Kayıt kimliği oyun sonu ekranıyla aynıdır: ekran yine de görünürse ikinci kez yazılmaz.
 */
function useForfeitLoss(session: GameSession, snapshot: GameSnapshot, opponentName: string) {
  const add = useRecordsStore((s) => s.add);
  const reward = useWalletStore((s) => s.reward);
  return () => {
    const stats = shotStats(snapshot.view.opponent.incoming);
    const id = resultId(session, snapshot);
    add({
      id,
      at: Date.now(),
      playerId: snapshot.me.id,
      playerName: snapshot.me.displayName,
      mode: session.mode,
      opponentName,
      won: false,
      shots: stats.shots,
      hits: stats.hits,
      turns: Math.ceil(snapshot.view.turnNumber / 2),
      score: arcadeScore({ won: false, shots: stats.shots, hits: stats.hits }),
    });
    reward(
      snapshot.me.id,
      id,
      goldDelta({
        won: false,
        mode: session.mode,
        level: session.mode === 'ai' ? session.level : undefined,
      }),
    );
  };
}

/** Rakip koptuysa kırmızı uyarı + geri sayım; geliştirmede kopmayı dene düğmesi. */
function ConnectionNotice({
  session,
  snapshot,
}: {
  session: Extract<GameSession, { mode: 'online' }>;
  snapshot: GameSnapshot;
}) {
  const down = snapshot.opponentConnection === 'disconnected';
  const left = useCountdown(snapshot.reconnectEndsAt);
  // Telefon: gerçek css pikseli; gösterecek bir şey yokken boş kutu aralık eklemesin.
  const { phone } = useLayout();
  const dev = __DEV__ && Boolean(session.transport.simulateOpponentDisconnect);
  if (phone && !down && !dev) return null;
  return (
    <View style={styles.notice}>
      {down ? (
        <Txt size={phone ? M.vt.body : 32} align="center" color={A.red} role="alert">
          {t('arcade.battle.disconnected', { time: left === null ? '' : formatSeconds(left) })}
        </Txt>
      ) : null}
      {__DEV__ && session.transport.simulateOpponentDisconnect ? (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            down
              ? session.transport.simulateOpponentReconnect?.()
              : session.transport.simulateOpponentDisconnect?.()
          }
        >
          <Txt size={phone ? M.vt.small : 26} align="center" color={A.faded}>
            {down ? t('battle.devReconnect') : t('battle.devDisconnect')}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Aynı cihazda iki kişi: iki koltuğun görünümü; her sıra değişiminde "cihazı devret" perdesi.
 * Perde inene kadar hiçbir tahta görünmez (rakibin gemileri gizli kalır).
 */
export function HotseatGame({ session }: { session: Extract<GameSession, { mode: 'hotseat' }> }) {
  const snaps = [
    useGameSnapshot(session.transports[0]),
    useGameSnapshot(session.transports[1]),
  ] as const;
  const [viewer, setViewer] = useState<Seat>(0);
  const [armed, setArmed] = useState(false);
  const phase = snaps[0].view.phase;
  // Kayıt, cihazın sahibi (1. koltuk) adına.
  useGameResult(session, snaps[0], up(snaps[0].opponent.displayName));

  // Bu anda cihazı kimin tutması gerektiği.
  const desired: Seat =
    phase === 'placement'
      ? snaps[0].view.me.ready
        ? 1
        : 0
      : phase === 'battle'
        ? snaps[0].view.turn
        : viewer;
  const needsHandoff = desired !== viewer;
  const guard = useExitGuard(phase === 'battle', () => {
    if (phase === 'battle') session.transports[viewer].send({ type: 'forfeit', reason: 'resign' });
    toLobby(session);
  });

  // Savaşta atış sonucunu kısa süre göster, sonra perdeyi indir.
  useEffect(() => {
    if (!needsHandoff || phase !== 'battle') return;
    const id = setTimeout(() => setArmed(true), 1200);
    return () => clearTimeout(id);
  }, [needsHandoff, phase, desired]);

  if (needsHandoff && (phase !== 'battle' || armed)) {
    return (
      <>
        <HandoffScreen
          to={snaps[desired].me.displayName}
          from={snaps[viewer].me.displayName}
          onReady={() => {
            setViewer(desired);
            setArmed(false);
          }}
        />
        {guard.modal}
      </>
    );
  }

  const snapshot = snaps[viewer];
  const transport = session.transports[viewer];
  if (phase === 'placement') {
    return (
      <PlacementScreen
        key={viewer}
        modeLabel={arcadeModeLabel(session)}
        onModePress={() => toLobby(session)}
        onBack={() => toLobby(session)}
        title={t('arcade.flow.placeTitle', { name: up(snapshot.me.displayName) })}
        opponentName={up(snapshot.opponent.displayName)}
        opponentReady={snapshot.view.opponent.ready}
        onReady={(fleet) => transport.send({ type: 'placeFleet', fleet })}
      />
    );
  }
  if (phase === 'finished') {
    return (
      <GameOverScreen
        snapshot={snapshot}
        neutral
        onRematch={() => transport.send({ type: 'rematch' })}
        onLobby={() => toLobby(session)}
      />
    );
  }
  return (
    <>
      <BattleScreen
        key={viewer}
        snapshot={snapshot}
        onFire={(at) => transport.send({ type: 'fire', at })}
        onResign={() => transport.send({ type: 'forfeit', reason: 'resign' })}
        onLeave={guard.exit}
      />
      {guard.modal}
    </>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    notice: { gap: 6, alignItems: 'center' },
  }),
);
