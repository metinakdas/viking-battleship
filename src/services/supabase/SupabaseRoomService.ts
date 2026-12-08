import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { DEFAULT_SETTINGS, isValidSettings, type GameSettings } from '@/game';
import type { AvatarId, Player } from '@/services/auth';
import {
  ROOM_ERROR_CODES,
  RoomError,
  type Room,
  type RoomErrorCode,
  type RoomPlayer,
  type RoomService,
  type RoomStatus,
} from '@/services/room/types';

import type { RealtimeChatService } from './RealtimeChatService';
import type { UserRealtime } from './realtime';
import { rpcErrorCode } from './rows';

export type SupabaseRoomOptions = {
  client: SupabaseClient;
  user: UserRealtime;
  chat: RealtimeChatService;
  /** Oda kodu → paylaşılacak link. */
  buildUrl: (code: string) => string;
  /** Oyun başlayınca maçı açıp oturum olarak kaydeder (oyun ekranı hemen açılsın). */
  openMatch: (matchId: string, me: Player) => Promise<unknown>;
};

/** Sunucudaki sıra numarası: bildirim ile yanıt ters sırada gelirse eskisi atılır. */
type RoomState = { room: Room; version: number };

/** Odadayken nabız aralığı (sunucu 90 sn görünmeyen misafiri, 2 dk görünmeyen kurucuyu düşürür). */
export const ROOM_HEARTBEAT_MS = 10_000;

/**
 * Gerçek oda kodu akışı: oda sunucuda (public.rooms) tutulur, kod başka cihazdan girilir.
 * Değişiklikler iki oyuncunun 'user:<id>' kanalına odanın son hâliyle gelir; RPC yanıtı da
 * aynı biçimdedir. Bildirim ve yanıt ters sırada gelebileceği için eski olan atılır.
 * Odadayken join_room nabız olarak düzenli çağrılır: kaçan bildirim (ör. oyunun başlaması)
 * en geç bir nabızda, uygulama öne gelince ya da kanal yeniden bağlanınca hemen telafi edilir.
 * Oda sohbeti 'room:<KOD>:<misafir id>' kanalında Broadcast ile gider (veritabanına yazılmaz).
 */
export class SupabaseRoomService implements RoomService {
  private readonly rooms = new Map<string, RoomState>();
  private readonly listeners = new Map<string, Set<(room: Room) => void>>();
  private readonly chatLinks = new Map<
    string,
    { topic: string; channel: RealtimeChannel; unbind: () => void }
  >();
  private readonly beats = new Map<string, ReturnType<typeof setInterval>>();
  private readonly syncing = new Map<string, Promise<void>>();
  /** Oda başına sırayla giden işlemler (ayar değişiklikleri birbirini ezmesin). */
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly pendingSettings = new Map<string, GameSettings>();
  /** Bu cihazdan atılan oyuncular: sohbete "ayrıldı" yerine "çıkarıldı" düşer. */
  private readonly kicked = new Set<string>();
  private me: Player | null = null;
  private token: string | null = null;

  constructor(private readonly options: SupabaseRoomOptions) {
    options.user.on('room', (payload) => void this.apply(payload));
    // Kanal koptu ve yeniden bağlandıysa arada kaçan değişiklikleri al.
    options.user.on('ready', () => this.syncAll());
    AppState.addEventListener('change', (state) => {
      if (state === 'active') this.syncAll();
    });
    // Sekme kapanınca misafir odadan çıkar (sonraki gelen hemen girebilsin). Kurucu çıkmaz:
    // yenilemede oda kapanmasın; giden kurucunun odası nabızsızlıktan kapanır.
    void options.client.auth.getSession().then(({ data }) => {
      this.token = data.session?.access_token ?? null;
    });
    options.client.auth.onAuthStateChange((_event, session) => {
      this.token = session?.access_token ?? null;
    });
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.leaveOnUnload());
    }
  }

  async createRoom(host: Player, settings?: Partial<GameSettings>): Promise<Room> {
    const merged = { ...DEFAULT_SETTINGS, ...settings };
    if (!isValidSettings(merged)) throw new RoomError('invalid_settings');
    this.me = host;
    const data = await this.rpc('create_room', {
      p_turn_seconds: merged.turnSeconds,
      p_extra_shot: merged.extraShotOnHit,
      p_timeout_policy: merged.timeoutPolicy,
    });
    return this.require(await this.apply(data));
  }

  async joinByCode(code: string, player: Player): Promise<Room> {
    this.me = player;
    // Az önce kurduğumuz oda (/room/new → /room/KOD): ikinci bir istek beklemeden göster.
    const cached = this.rooms.get(code)?.room;
    if (cached?.status === 'waiting' && cached.players.some((p) => p.player.id === player.id)) {
      return cached;
    }
    // Bildirimler 'user:<id>' kanalından gelir: kanal hazır olmadan katılırsak ilk değişiklik kaçmasın.
    await this.options.user.whenReady(3000);
    const data = await this.rpc('join_room', { p_code: code });
    return this.require(await this.apply(data));
  }

  getRoom(code: string): Room | null {
    return this.rooms.get(code)?.room ?? null;
  }

  leaveRoom(code: string, _playerId: string): void {
    if (!this.rooms.has(code) && !this.beats.has(code)) return;
    this.unwatch(code);
    this.closeChat(code);
    this.rooms.delete(code);
    this.pendingSettings.delete(code);
    // Yoldaki nabız (join_room) çıkıştan sonra işlenirse bizi odaya geri eklerdi: önce o bitsin.
    // supabase-js istekleri tembeldir: then() çağrılmadan gönderilmez.
    const before = this.syncing.get(code) ?? Promise.resolve();
    void before.then(() =>
      this.options.client
        .rpc('leave_room', { p_code: code })
        .then(({ error }) => error && console.warn('[room]', rpcErrorCode(error))),
    );
  }

  async setReady(code: string, _playerId: string, ready: boolean): Promise<void> {
    await this.enqueue(code, async () =>
      this.apply(await this.rpc('set_room_ready', { p_code: code, p_ready: ready })),
    );
  }

  async updateSettings(code: string, _byId: string, patch: Partial<GameSettings>): Promise<void> {
    // Art arda değişiklikler: her biri bir öncekinin üstüne kurulur (yanıt beklenirken eski ayar
    // önbellekte olsa da) ve sunucuya sırayla gider.
    const current =
      this.pendingSettings.get(code) ?? this.rooms.get(code)?.room.settings ?? DEFAULT_SETTINGS;
    const next = { ...current, ...patch };
    if (!isValidSettings(next)) throw new RoomError('invalid_settings');
    this.pendingSettings.set(code, next);
    try {
      await this.enqueue(code, async () =>
        this.apply(
          await this.rpc('update_room_settings', {
            p_code: code,
            p_turn_seconds: next.turnSeconds,
            p_extra_shot: next.extraShotOnHit,
            p_timeout_policy: next.timeoutPolicy,
          }),
        ),
      );
    } finally {
      if (this.pendingSettings.get(code) === next) this.pendingSettings.delete(code);
    }
  }

  async kickPlayer(code: string, _byId: string, targetId: string): Promise<void> {
    this.kicked.add(targetId);
    try {
      await this.enqueue(code, async () =>
        this.apply(await this.rpc('kick_room_player', { p_code: code, p_target: targetId })),
      );
    } finally {
      this.kicked.delete(targetId);
    }
  }

  async startGame(code: string, _byId: string): Promise<Room> {
    return this.require(await this.apply(await this.rpc('start_room_game', { p_code: code })));
  }

  onRoomUpdate(code: string, listener: (room: Room) => void): () => void {
    const set = this.listeners.get(code) ?? new Set();
    set.add(listener);
    this.listeners.set(code, set);
    return () => set.delete(listener);
  }

  /** İşlemi odanın sırasına ekler; önceki işlem hata verse de sıra ilerler. */
  private enqueue<T>(code: string, task: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(code) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    this.queues.set(code, tail);
    void tail.then(() => {
      if (this.queues.get(code) === tail) this.queues.delete(code);
    });
    return run;
  }

  /** Odadayken düzenli nabız. */
  private watch(code: string): void {
    if (this.beats.has(code)) return;
    this.beats.set(
      code,
      setInterval(() => void this.sync(code), ROOM_HEARTBEAT_MS),
    );
  }

  private unwatch(code: string): void {
    const id = this.beats.get(code);
    if (id !== undefined) clearInterval(id);
    this.beats.delete(code);
  }

  private syncAll(): void {
    for (const code of this.beats.keys()) void this.sync(code);
  }

  /** Odanın son hâlini sunucudan al (nabız). Oda kapandıysa ekrana "kapandı" olarak düşer. */
  private sync(code: string): Promise<void> {
    const running = this.syncing.get(code);
    if (running) return running;
    const task = this.rpc('join_room', { p_code: code })
      .then(async (data) => {
        if (this.beats.has(code)) await this.apply(data);
      })
      .catch((e: unknown) => {
        if (!this.beats.has(code)) return;
        if (e instanceof RoomError && e.code === 'not_found') this.markClosed(code);
      })
      .finally(() => this.syncing.delete(code));
    this.syncing.set(code, task);
    return task;
  }

  private markClosed(code: string): void {
    const prev = this.rooms.get(code);
    if (!prev) return;
    void this.commit({
      room: { ...prev.room, status: 'closed', players: [] },
      version: prev.version,
    });
  }

  /** Sekme kapanırken: istek sayfa gittikten sonra da tamamlanır (keepalive). */
  private leaveOnUnload(): void {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const me = this.me;
    if (!url || !key || !this.token || !me) return;
    for (const code of this.beats.keys()) {
      const room = this.rooms.get(code)?.room;
      if (!room || room.hostId === me.id || room.status !== 'waiting') continue;
      void fetch(`${url}/rest/v1/rpc/leave_room`, {
        method: 'POST',
        keepalive: true,
        headers: {
          apikey: key,
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_code: code }),
      }).catch(() => undefined);
    }
  }

  private async rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.options.client.rpc(name, args);
    if (error) {
      const code = rpcErrorCode(error);
      if ((ROOM_ERROR_CODES as readonly string[]).includes(code)) {
        throw new RoomError(code as RoomErrorCode);
      }
      throw new Error(code);
    }
    return data;
  }

  private require(room: Room | null): Room {
    if (!room) throw new Error('unknown');
    return room;
  }

  /**
   * Sunucudan gelen oda (yanıt ya da bildirim). Eskiyse yok sayılır ve önbellekteki döner.
   * Oyun başladıysa önce maç açılır, sonra dinleyiciler haber alır (oyun ekranı beklemeden açılsın).
   */
  private async apply(payload: unknown): Promise<Room | null> {
    const parsed = this.parse(payload);
    return parsed ? this.commit(parsed) : null;
  }

  private async commit(parsed: RoomState): Promise<Room | null> {
    const { room, version } = parsed;
    const prev = this.rooms.get(room.code);
    if (prev && version < prev.version) return prev.room;
    this.rooms.set(room.code, parsed);

    const me = this.me;
    const inRoom = !!me && room.players.some((p) => p.player.id === me.id);
    if (prev && room.status === 'waiting') this.announce(prev.room, room);

    if (room.status === 'waiting' && inRoom) {
      this.openChat(room);
      this.watch(room.code);
    } else {
      this.closeChat(room.code);
      this.unwatch(room.code);
    }

    if (room.status === 'inGame' && room.gameId && me) {
      if (prev?.room.status !== 'inGame') this.options.chat.postSystem(room.code, 'gameStarted');
      // Yanıt ve bildirim ikisi de gelir: ikisi de aynı açılışı bekler (openMatch tekilleştirir),
      // böylece oyun ekranına maç kaydı hazır olmadan geçilmez.
      try {
        await this.options.openMatch(room.gameId, me);
      } catch {
        // Oyun ekranı maçı kendisi de açmayı dener.
      }
    }
    // Açılış sürerken daha yeni bir hâl geldiyse onu yayınlama sırası ona kalsın.
    if (this.rooms.get(room.code) !== parsed) return this.rooms.get(room.code)?.room ?? room;
    this.listeners.get(room.code)?.forEach((l) => l(room));
    return room;
  }

  /** Katılma / ayrılma sohbete sistem satırı olarak düşer (yalnızca bu cihazda). */
  private announce(before: Room, after: Room): void {
    const ids = (r: Room) => new Set(r.players.map((p) => p.player.id));
    const was = ids(before);
    const now = ids(after);
    for (const p of after.players) {
      if (!was.has(p.player.id)) {
        this.options.chat.postSystem(after.code, 'joined', { name: p.player.displayName });
      }
    }
    for (const p of before.players) {
      if (!now.has(p.player.id) && p.player.id !== this.me?.id) {
        const kind = this.kicked.has(p.player.id) ? 'kicked' : 'left';
        this.options.chat.postSystem(after.code, kind, { name: p.player.displayName });
      }
    }
  }

  /**
   * Sohbet kanalı o anki iki oyuncuya özel ('room:<KOD>:<misafir id>'): misafir değişince kanal
   * da değişir, atılan ya da çıkan oyuncu yeni misafirin konuşmasına karışamaz.
   */
  private openChat(room: Room): void {
    const { code } = room;
    const guest = room.players.find((p) => p.player.id !== room.hostId);
    if (!guest) {
      this.closeChat(code);
      return;
    }
    const topic = `room:${code}:${guest.player.id}`;
    if (this.chatLinks.get(code)?.topic === topic) return;
    this.closeChat(code);
    const { client, chat } = this.options;
    const channel = client.channel(topic, {
      config: { private: true, broadcast: { self: false } },
    });
    channel
      // Kanala yalnızca odanın iki oyuncusu girebilir (RLS); gönderen kimliği yükten alınmaz.
      .on('broadcast', { event: 'chat' }, ({ payload }) => {
        const other = this.rooms
          .get(code)
          ?.room.players.find((p) => p.player.id !== this.me?.id)?.player;
        if (other) chat.receive(code, payload, other);
      })
      .subscribe();
    const unbind = chat.bind(code, (message) => {
      void channel.send({ type: 'broadcast', event: 'chat', payload: message });
    });
    this.chatLinks.set(code, { topic, channel, unbind });
  }

  private closeChat(code: string): void {
    const link = this.chatLinks.get(code);
    if (!link) return;
    link.unbind();
    void this.options.client.removeChannel(link.channel);
    this.chatLinks.delete(code);
  }

  /** Ağdan gelen yük: biçim denetlenir, bozuksa yok sayılır. */
  private parse(payload: unknown): RoomState | null {
    if (typeof payload !== 'object' || payload === null) return null;
    const p = payload as Record<string, unknown>;
    if (typeof p.code !== 'string' || typeof p.hostId !== 'string') return null;
    const status = p.status as RoomStatus;
    if (status !== 'waiting' && status !== 'inGame' && status !== 'closed') return null;
    const s = (p.settings ?? {}) as Record<string, unknown>;
    const settings: GameSettings = {
      turnSeconds: Number(s.turnSeconds),
      extraShotOnHit: s.extraShotOnHit === true,
      timeoutPolicy: s.timeoutPolicy === 'skipTurn' ? 'skipTurn' : 'randomShot',
    };
    if (!isValidSettings(settings)) return null;
    const players: RoomPlayer[] = [];
    for (const entry of Array.isArray(p.players) ? p.players : []) {
      const e = entry as { player?: Record<string, unknown>; ready?: unknown };
      const pl = e.player;
      if (!pl || typeof pl.id !== 'string' || typeof pl.displayName !== 'string') continue;
      players.push({
        player: {
          id: pl.id,
          displayName: pl.displayName,
          avatar: String(pl.avatar ?? '') as AvatarId,
          isGuest: pl.isGuest === true,
        },
        ready: e.ready === true,
      });
    }
    const version = typeof p.version === 'number' ? p.version : Number(p.version ?? 0);
    return {
      room: {
        code: p.code,
        url: this.options.buildUrl(p.code),
        hostId: p.hostId,
        players,
        settings,
        status,
        gameId: typeof p.gameId === 'string' ? p.gameId : null,
      },
      version: Number.isFinite(version) ? version : 0,
    };
  }
}
