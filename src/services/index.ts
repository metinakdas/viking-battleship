import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

import { MockAuthService, type AuthService, type Player } from './auth';
import { MockChatService } from './chat/MockChatService';
import type { ChatService } from './chat/types';
import { MockMatchmakingService } from './room/MockMatchmakingService';
import { MockRoomService } from './room/MockRoomService';
import type { MatchmakingService, RoomService } from './room/types';
import { createOnlineServices, supabase } from './supabase';
import { createOnlineSession } from './transport/sessions';

/** Paylaşılan oda linki: web'de bu sitenin adresi, uygulamada amiralbatti://room/CODE. */
function roomUrl(code: string): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/room/${code}`;
  }
  return Linking.createURL(`/room/${code}`);
}

/**
 * Gerçek sunucu: EXPO_PUBLIC_SUPABASE_URL ve _PUBLISHABLE_KEY tanımlıysa Supabase (kimlik,
 * eşleşme, çevrimiçi maç, maç içi sohbet, dostlar). Tanımlı değilse her şey cihazda, sahte.
 */
const online = supabase ? createOnlineServices(supabase, { buildRoomUrl: roomUrl }) : null;

const chat = online?.chat ?? new MockChatService();

/**
 * Servis kayıt defteri. UI servisleri yalnızca buradan alır.
 * Oda kodu: sunucu varsa gerçek oda (arkadaş kodla girer); yoksa cihazda sahte oda, bot rakip.
 */
export const services: {
  auth: AuthService;
  chat: ChatService;
  rooms: RoomService;
  matchmaking: MatchmakingService;
} = {
  auth: online?.auth ?? new MockAuthService(AsyncStorage),
  chat,
  rooms:
    online?.rooms ??
    new MockRoomService({
      chat,
      onBotJoined: (code, bot) => (chat as MockChatService).setAutoReply(code, bot),
      buildUrl: roomUrl,
      startSession: (room, me, opponent) =>
        createOnlineSession({
          me,
          opponent,
          chat,
          channel: room.code,
          roomCode: room.code,
          settings: room.settings,
        }).id,
    }),
  matchmaking:
    online?.matchmaking ??
    new MockMatchmakingService({
      startSession: (me, opponent) => {
        const session = createOnlineSession({ me, opponent, chat });
        (chat as MockChatService).setAutoReply(session.id, opponent);
        return session.id;
      },
    }),
};

/** Yalnızca gerçek sunucuda: dostlar/özel mesajlar ve çevrimiçi durumu. */
export const social = online?.social ?? null;
export const presence = online?.presence ?? null;

/** Sayfa yenilenince ya da paylaşılan linkle gelinince gerçek maçı yeniden açar. */
export async function resumeOnlineMatch(matchId: string, me: Player): Promise<boolean> {
  if (!online || !/^[0-9a-f-]{36}$/i.test(matchId)) return false;
  try {
    await online.openMatch(matchId, me);
    return true;
  } catch {
    return false;
  }
}
