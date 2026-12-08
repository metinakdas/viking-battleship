import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { PxButton, Txt, useLayout } from '@/features/arcade/kit';
import { M, MButton } from '@/features/arcade/mobile';
import { BigTitle, CenterCard } from '@/features/arcade/screens/FlowScreens';
import { RoomScreen } from '@/features/arcade/screens/RoomScreen';
import { A } from '@/features/arcade/theme';
import { t, upperLocale } from '@/i18n';
import { services } from '@/services';
import { isValidRoomCode, normalizeRoomCode } from '@/services/room/code';
import { RoomError, type Room } from '@/services/room/types';
import { ECONOMY } from '@/features/shop/catalog';
import { useAuthStore } from '@/store/authStore';
import { useWalletStore } from '@/store/walletStore';

/** Ekrandan çıkışta odadan ayrılma; Strict Mode'un sök-tak turunda iptal edilir. */
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * /room/new → yeni oda kurar ve /room/KOD'a geçer.
 * /room/KOD → odaya katılır (link ya da kodla). Oyun başlayınca /game/[id].
 */
export default function RoomRoute() {
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const player = useAuthStore((s) => s.player);
  const [room, setRoom] = useState<Room | null>(null);
  /** Hata ekranı: başlık (ör. ODA DOLU) ve açıklama. */
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const entered = useRef<string | null>(null);
  // Telefon: gerçek css pikseli (tuval yok).
  const { phone } = useLayout();

  useEffect(() => {
    if (!player || !raw || entered.current === raw) return;
    entered.current = raw;
    // Servis çağrısı yan etkidir; sonucu render dışında (mikrogörevde) duruma yaz.
    void Promise.resolve().then(async () => {
      try {
        if (raw === 'new') {
          // Oda kurmak altınla: bedel oda gerçekten kurulunca düşer, kurulamazsa geri verilir.
          const wallet = useWalletStore.getState();
          if (!wallet.spend(player.id, ECONOMY.roomCost)) {
            router.replace('/shop?need=room');
            return;
          }
          try {
            const created = await services.rooms.createRoom(player);
            router.replace(`/room/${created.code}`);
          } catch (e) {
            wallet.refund(player.id, ECONOMY.roomCost);
            throw e;
          }
          return;
        }
        const code = normalizeRoomCode(raw);
        if (!isValidRoomCode(code)) throw new RoomError('not_found');
        const joined = await services.rooms.joinByCode(code, player);
        // Sayfa yenilendiğinde oyun çoktan başlamışsa doğrudan maça.
        if (joined.status === 'inGame' && joined.gameId) {
          router.replace(`/game/${joined.gameId}`);
          return;
        }
        setRoom(joined);
      } catch (e) {
        setError(errorScreen(e));
      }
    });
  }, [raw, player]);

  const code = room?.code;
  const meId = player?.id;

  // Ekrandan her çıkış (geri tuşu, menü, başka sayfa) odadan ayrılmaktır; oyun başladıysa
  // sunucu çıkışı yok sayar. Sekme kapanması servis içinde ele alınır.
  useEffect(() => {
    if (!code || !meId) return;
    const pending = leaving.get(code);
    if (pending !== undefined) clearTimeout(pending);
    leaving.delete(code);
    return () => {
      leaving.set(
        code,
        setTimeout(() => {
          leaving.delete(code);
          if (services.rooms.getRoom(code)?.status === 'waiting') {
            services.rooms.leaveRoom(code, meId);
          }
        }, 0),
      );
    };
  }, [code, meId]);

  useEffect(() => {
    if (!code) return;
    return services.rooms.onRoomUpdate(code, (r) => {
      setRoom(r);
      if (r.status === 'inGame' && r.gameId) router.replace(`/game/${r.gameId}`);
      // Kurucu attıysa oda artık bizi içermez.
      else if (r.status === 'waiting' && !r.players.some((p) => p.player.id === meId)) {
        setError(errorScreen(new RoomError('not_in_room')));
      }
    });
  }, [code, meId]);

  const leave = () => {
    if (room && player) services.rooms.leaveRoom(room.code, player.id);
    router.replace('/lobby');
  };

  if (!player) return null;
  if (error || room?.status === 'closed') {
    const shown = error ?? {
      title: t('arcade.room.closedTitle'),
      message: t('room.errors.not_found'),
    };
    return (
      <CenterCard chip={t('arcade.modes.online')} onBack={() => router.replace('/lobby')}>
        <BigTitle color={A.red}>{shown.title}</BigTitle>
        <Txt size={phone ? M.vt.body : 34} align="center" color={A.textSoft} role="alert">
          {shown.message.toLocaleUpperCase(upperLocale())}
        </Txt>
        {phone ? (
          <MButton
            label={t('arcade.flow.menu')}
            variant="secondary"
            onPress={() => router.replace('/lobby')}
            style={{ alignSelf: 'stretch' }}
          />
        ) : (
          <PxButton
            label={t('arcade.flow.menu')}
            variant="secondary"
            onPress={() => router.replace('/lobby')}
            style={{ alignSelf: 'stretch' }}
          />
        )}
      </CenterCard>
    );
  }
  if (!room) {
    return (
      <CenterCard>
        <Txt font="press" size={phone ? M.press.label : 28} align="center" color={A.yellow}>
          {t('arcade.room.joining')}
        </Txt>
      </CenterCard>
    );
  }
  return <RoomScreen room={room} me={player} onLeave={leave} />;
}

/** Odaya girilemedi / odadan düşüldü: başlık durumu söyler (dolu, çıkarıldın, bulunamadı). */
function errorScreen(e: unknown): { title: string; message: string } {
  if (!(e instanceof RoomError)) {
    return { title: t('arcade.room.notFound'), message: t('auth.errors.unknown') };
  }
  const title =
    e.code === 'full'
      ? t('arcade.room.fullTitle')
      : e.code === 'not_in_room'
        ? t('arcade.room.kickedTitle')
        : t('arcade.room.notFound');
  return { title, message: t(`room.errors.${e.code}`) };
}
