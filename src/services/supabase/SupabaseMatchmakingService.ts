import type { SupabaseClient } from '@supabase/supabase-js';

import type { Player } from '@/services/auth';
import {
  MatchmakingCancelled,
  type MatchFound,
  type MatchmakingService,
} from '@/services/room/types';

import type { UserRealtime } from './realtime';
import { rpcErrorCode } from './rows';

/** Sırada beklerken yer tazeleme aralığı (sunucu 60 sn tazelenmeyen kaydı eşleştirmez). */
const REQUEUE_MS = 20_000;

type FindResult = { status: 'queued' } | { status: 'matched'; match_id: string };

export type SupabaseMatchmakingOptions = {
  client: SupabaseClient;
  user: UserRealtime;
  /** Maçı açıp oturumu kaydeder; rakibi döner. */
  openMatch: (matchId: string, me: Player) => Promise<Player>;
};

/**
 * Gerçek eşleşme: find_match RPC'si sıradaki oyuncuyu kilitleyip (FOR UPDATE SKIP LOCKED) maçı
 * kurar. Sırada bekleyen, 'user:<id>' kanalında kendisi için açılan maçı dinler; bildirim kaçarsa
 * 20 sn'de bir yapılan yeniden çağrı maçı zaten döndürür.
 */
export class SupabaseMatchmakingService implements MatchmakingService {
  private pending: { reject: (e: Error) => void; stop: () => void } | null = null;

  constructor(private readonly options: SupabaseMatchmakingOptions) {}

  findRandomOpponent(me: Player): Promise<MatchFound> {
    this.cancel();
    const { client, user, openMatch } = this.options;

    return new Promise<MatchFound>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unlisten: () => void = () => {};

      const stop = () => {
        done = true;
        if (timer) clearTimeout(timer);
        unlisten();
      };
      const finish = async (matchId: string) => {
        if (done) return;
        stop();
        this.pending = null;
        try {
          const opponent = await openMatch(matchId, me);
          resolve({ gameId: matchId, opponent });
        } catch (e) {
          reject(e instanceof Error ? e : new Error('match_not_found'));
        }
      };
      const attempt = async () => {
        if (done) return;
        const { data, error } = await client.rpc('find_match');
        if (done) return;
        if (error) {
          stop();
          this.pending = null;
          reject(new Error(rpcErrorCode(error)));
          return;
        }
        const result = data as FindResult;
        if (result.status === 'matched') void finish(result.match_id);
        else timer = setTimeout(() => void attempt(), REQUEUE_MS);
      };

      this.pending = { reject, stop };
      unlisten = user.on('matchCreated', (row) => {
        if (row.player1_id === me.id && row.status === 'placing') void finish(row.id);
      });
      // Önce kanal dinlemeye başlasın, sonra sıraya gir: bildirim arada kaçmasın.
      void user.whenReady().then(attempt);
    });
  }

  cancel(): void {
    if (!this.pending) return;
    this.pending.stop();
    this.pending.reject(new MatchmakingCancelled());
    this.pending = null;
    // supabase-js istekleri tembeldir: then() çağrılmadan gönderilmez.
    void this.options.client.rpc('leave_queue').then(() => undefined);
  }
}
