import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import type { MatchRow, MessageRow } from './rows';

export type PresenceStatus = 'online' | 'in_game';

/**
 * "Çevrimiçi / Oyunda" durumu: herkesin girdiği 'online' Presence kanalı. Anahtar kullanıcı
 * kimliğidir; arkadaş listesi kendi arkadaşlarını bu durumdan okur. Veritabanına yazılmaz.
 */
export class OnlinePresence {
  private channel: RealtimeChannel | null = null;
  private userId: string | null = null;
  private status: PresenceStatus = 'online';
  private subscribed = false;
  private states: ReadonlyMap<string, PresenceStatus> = new Map();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly client: SupabaseClient) {}

  start(userId: string): void {
    if (this.userId === userId) return;
    this.stop();
    this.userId = userId;
    const channel = this.client.channel('online', {
      config: { private: true, presence: { key: userId } },
    });
    channel
      .on('presence', { event: 'sync' }, () => {
        const next = new Map<string, PresenceStatus>();
        for (const [key, metas] of Object.entries(channel.presenceState())) {
          const list = metas as unknown as { status?: string }[];
          next.set(key, list.some((m) => m.status === 'in_game') ? 'in_game' : 'online');
        }
        this.states = next;
        this.emit();
      })
      .subscribe((status) => {
        this.subscribed = status === 'SUBSCRIBED';
        if (this.subscribed) void channel.track({ status: this.status });
      });
    this.channel = channel;
  }

  stop(): void {
    if (this.channel) void this.client.removeChannel(this.channel);
    this.channel = null;
    this.userId = null;
    this.subscribed = false;
    this.states = new Map();
    this.emit();
  }

  setStatus(status: PresenceStatus): void {
    if (this.status === status) return;
    this.status = status;
    if (this.channel && this.subscribed) void this.channel.track({ status });
  }

  /** Değişmez anlık görüntü (useSyncExternalStore). */
  getStates(): ReadonlyMap<string, PresenceStatus> {
    return this.states;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
}

type UserEvents = {
  matchCreated: MatchRow;
  message: MessageRow;
  friendship: null;
  /** Oda değişti: yük odanın son hâli (veritabanı tetikleyicisinden, doğrulanmadan önce). */
  room: unknown;
  /** Kanal dinlemeye başladı (ilk kez ya da kopup yeniden bağlanınca). */
  ready: null;
};

/**
 * Kullanıcıya özel bildirim kanalı ('user:<id>'): eşleşme (kuyrukta bekleyen için yeni maç),
 * gelen özel mesajlar (Postgres Changes, satırlar RLS'ten geçer) ve arkadaşlık değişiklikleri
 * (veritabanından Broadcast, boş yük: yalnızca "listeyi tazele").
 */
export class UserRealtime {
  private channel: RealtimeChannel | null = null;
  private userId: string | null = null;
  private ready = false;
  private waiters: (() => void)[] = [];
  private readonly handlers: { [K in keyof UserEvents]: Set<(v: UserEvents[K]) => void> } = {
    matchCreated: new Set(),
    message: new Set(),
    friendship: new Set(),
    room: new Set(),
    ready: new Set(),
  };

  constructor(private readonly client: SupabaseClient) {}

  start(userId: string): void {
    if (this.userId === userId) return;
    this.stop();
    this.userId = userId;
    const channel = this.client.channel(`user:${userId}`, { config: { private: true } });
    channel
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'matches', filter: `player1_id=eq.${userId}` },
        (p) => this.emit('matchCreated', p.new as MatchRow),
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `receiver_id=eq.${userId}`,
        },
        (p) => this.emit('message', p.new as MessageRow),
      )
      // Arkadaşlık değişikliğini veritabanı tetikleyicisi Broadcast ile bildirir: Postgres
      // Changes RLS'li tablolarda süzgeçli DELETE olaylarını iletmediği için silmeler kaçıyordu.
      .on('broadcast', { event: 'friendship' }, () => this.emit('friendship', null))
      .on('broadcast', { event: 'room' }, ({ payload }) => this.emit('room', payload))
      .subscribe((status) => {
        this.ready = status === 'SUBSCRIBED';
        if (this.ready) {
          this.waiters.forEach((w) => w());
          this.waiters = [];
          // İlk bağlantıda da, kopup yeniden bağlanınca da: arada kaçanı isteyen eşitlesin.
          this.emit('ready', null);
        }
      });
    this.channel = channel;
  }

  stop(): void {
    if (this.channel) void this.client.removeChannel(this.channel);
    this.channel = null;
    this.userId = null;
    this.ready = false;
  }

  /** Kanal dinlemeye başlayınca (en fazla birkaç saniye bekler; sonra yine de devam edilir). */
  whenReady(timeoutMs = 5000): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve();
      }, timeoutMs);
      this.waiters.push(done);
    });
  }

  on<K extends keyof UserEvents>(event: K, handler: (v: UserEvents[K]) => void): () => void {
    const set = this.handlers[event] as Set<(v: UserEvents[K]) => void>;
    set.add(handler);
    return () => set.delete(handler);
  }

  private emit<K extends keyof UserEvents>(event: K, value: UserEvents[K]): void {
    for (const h of [...(this.handlers[event] as Set<(v: UserEvents[K]) => void>)]) h(value);
  }
}
