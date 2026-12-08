import type { SupabaseClient } from '@supabase/supabase-js';

import type { Player } from '@/services/auth';
import { getSession, registerOnlineSession } from '@/services/transport/sessions';

import { RealtimeChatService } from './RealtimeChatService';
import { OnlinePresence, UserRealtime } from './realtime';
import { SocialService } from './SocialService';
import { SupabaseAuthService } from './SupabaseAuthService';
import { SupabaseGameTransport } from './SupabaseGameTransport';
import { SupabaseMatchmakingService } from './SupabaseMatchmakingService';
import { SupabaseRoomService } from './SupabaseRoomService';

export { isOnlineBackend, supabase } from './client';
export type { FriendEntry } from './SocialService';
export { DM_MAX_LENGTH, SocialError } from './SocialService';
export type { PresenceStatus } from './realtime';

/** Supabase'e bağlı servislerin hepsi; services/index.ts yapılandırma varsa bunu kullanır. */
export function createOnlineServices(
  client: SupabaseClient,
  options: { buildRoomUrl: (code: string) => string },
) {
  const auth = new SupabaseAuthService(client);
  const chat = new RealtimeChatService();
  const presence = new OnlinePresence(client);
  const user = new UserRealtime(client);
  const social = new SocialService(client, user);

  // Girişte kullanıcıya özel kanallar açılır, çıkışta kapanır.
  auth.onAuthChange((player) => {
    if (player) {
      presence.start(player.id);
      user.start(player.id);
    } else {
      presence.stop();
      user.stop();
    }
  });

  const opening = new Map<string, Promise<SupabaseGameTransport>>();

  /** Maçı açar ve oturum olarak kaydeder (oturum kimliği = maç kimliği). Aynı anda iki kez açılmaz. */
  async function openMatch(matchId: string, me: Player): Promise<Player> {
    const existing = getSession(matchId);
    if (existing?.mode === 'online') return existing.transport.getSnapshot().opponent;
    let pending = opening.get(matchId);
    if (!pending) {
      pending = SupabaseGameTransport.open({ client, matchId, me, chat, presence });
      opening.set(matchId, pending);
    }
    try {
      const transport = await pending;
      registerOnlineSession(matchId, transport, transport.channelName);
      return transport.getSnapshot().opponent;
    } finally {
      opening.delete(matchId);
    }
  }

  const matchmaking = new SupabaseMatchmakingService({ client, user, openMatch });
  const rooms = new SupabaseRoomService({
    client,
    user,
    chat,
    buildUrl: options.buildRoomUrl,
    openMatch,
  });

  return { auth, chat, presence, social, matchmaking, rooms, openMatch };
}
