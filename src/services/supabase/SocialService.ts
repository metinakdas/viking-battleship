import type { SupabaseClient } from '@supabase/supabase-js';

import type { UserRealtime } from './realtime';
import { rpcErrorCode, type FriendshipRow, type MessageRow, type ProfileRow } from './rows';

export type FriendProfile = Pick<ProfileRow, 'id' | 'username' | 'avatar_url'>;

export type FriendEntry = {
  readonly friendshipId: string;
  readonly user: FriendProfile;
  /** Gelen istek, gönderilen istek, dost ya da benim engellediğim. */
  readonly kind: 'incoming' | 'outgoing' | 'friend' | 'blocked';
};

export const DM_MAX_LENGTH = 500;

export class SocialError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SocialError';
  }
}

type FriendshipWithProfiles = FriendshipRow & {
  requester: FriendProfile;
  addressee: FriendProfile;
};

/**
 * Arkadaşlık ve kalıcı özel mesajlar. Durum değişiklikleri sunucu fonksiyonlarıyla, mesajlar
 * RLS'li tabloya doğrudan yazılır (yalnızca kabul edilmiş dostlar arasında). Yeni mesaj ve
 * istekler 'user:<id>' kanalından anlık gelir.
 */
export class SocialService {
  constructor(
    private readonly client: SupabaseClient,
    private readonly user: UserRealtime,
  ) {}

  async friends(me: string): Promise<FriendEntry[]> {
    const { data, error } = await this.client
      .from('friendships')
      .select(
        '*, requester:profiles!friendships_requester_id_fkey(id,username,avatar_url),' +
          ' addressee:profiles!friendships_addressee_id_fkey(id,username,avatar_url)',
      )
      .order('created_at')
      .returns<FriendshipWithProfiles[]>();
    if (error) throw new SocialError(rpcErrorCode(error));
    return (data ?? []).map((f) => {
      const mineRequest = f.requester_id === me;
      return {
        friendshipId: f.id,
        user: mineRequest ? f.addressee : f.requester,
        kind:
          f.status === 'accepted'
            ? 'friend'
            : f.status === 'blocked'
              ? 'blocked'
              : mineRequest
                ? 'outgoing'
                : 'incoming',
      };
    });
  }

  async sendRequest(username: string): Promise<void> {
    await this.rpc('send_friend_request', { p_username: username });
  }

  async respond(friendshipId: string, accept: boolean): Promise<void> {
    await this.rpc('respond_friend_request', { p_request_id: friendshipId, p_accept: accept });
  }

  /** Dostluktan çıkar, isteği geri al ya da engeli kaldır. */
  async remove(otherId: string): Promise<void> {
    await this.rpc('remove_friendship', { p_other_id: otherId });
  }

  async block(otherId: string): Promise<void> {
    await this.rpc('block_user', { p_other_id: otherId });
  }

  /** Son 100 mesaj, eskiden yeniye. */
  async conversation(me: string, other: string): Promise<MessageRow[]> {
    const { data, error } = await this.client
      .from('messages')
      .select('*')
      .or(
        `and(sender_id.eq.${me},receiver_id.eq.${other}),and(sender_id.eq.${other},receiver_id.eq.${me})`,
      )
      .order('created_at', { ascending: false })
      .limit(100)
      .returns<MessageRow[]>();
    if (error) throw new SocialError(rpcErrorCode(error));
    return (data ?? []).reverse();
  }

  async send(receiverId: string, content: string): Promise<MessageRow> {
    const text = content.trim();
    if (!text) throw new SocialError('empty');
    if ([...text].length > DM_MAX_LENGTH) throw new SocialError('too_long');
    const { data, error } = await this.client
      .from('messages')
      .insert({ receiver_id: receiverId, content: text })
      .select()
      .single<MessageRow>();
    if (error || !data) throw new SocialError(rpcErrorCode(error));
    return data;
  }

  async markRead(me: string, other: string): Promise<void> {
    await this.client
      .from('messages')
      .update({ is_read: true })
      .eq('receiver_id', me)
      .eq('sender_id', other)
      .eq('is_read', false);
  }

  /** Gönderen başına okunmamış mesaj sayısı. */
  async unreadCounts(me: string): Promise<Record<string, number>> {
    const { data } = await this.client
      .from('messages')
      .select('sender_id')
      .eq('receiver_id', me)
      .eq('is_read', false)
      .returns<Pick<MessageRow, 'sender_id'>[]>();
    const counts: Record<string, number> = {};
    for (const row of data ?? []) counts[row.sender_id] = (counts[row.sender_id] ?? 0) + 1;
    return counts;
  }

  onMessage(listener: (row: MessageRow) => void): () => void {
    return this.user.on('message', listener);
  }

  onFriendshipChange(listener: () => void): () => void {
    return this.user.on('friendship', listener);
  }

  private async rpc(name: string, args: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.rpc(name, args);
    if (error) throw new SocialError(rpcErrorCode(error));
  }
}
