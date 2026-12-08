import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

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

type RoomState = { room: Room; updatedAt: number };

/**
 * Gerçek oda kodu akışı: oda sunucuda (public.rooms) tutulur, kod başka cihazdan girilir.
 * Değişiklikler iki oyuncunun 'user:<id>' kanalına odanın son hâliyle gelir; RPC yanıtı da
 * aynı biçimdedir. Bildirim ve yanıt ters sırada gelebileceği için eski olan atılır.
 * Oda sohbeti 'room:<KOD>' kanalında Broadcast ile gider (veritabanına yazılmaz).
 */
export class SupabaseRoomService implements RoomService {
  private readonly rooms = new Map<string, RoomState>();
  private readonly listeners = new Map<string, Set<(room: Room) => void>>();
  private readonly chatLinks = new Map<string, { channel: RealtimeChannel; unbind: () => void }>();
  private me: Player | null = null;

  constructor(private readonly options: SupabaseRoomOptions) {
    options.user.on('room', (payload) => void this.apply(payload));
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
    this.closeChat(code);
    this.rooms.delete(code);
    // supabase-js istekleri tembeldir: then() çağrılmadan gönderilmez.
    void this.options.client
      .rpc('leave_room', { p_code: code })
      .then(({ error }) => error && console.warn('[room]', rpcErrorCode(error)));
  }

  async setReady(code: string, _playerId: string, ready: boolean): Promise<void> {
    await this.apply(await this.rpc('set_room_ready', { p_code: code, p_ready: ready }));
  }

  async updateSettings(code: string, _byId: string, patch: Partial<GameSettings>): Promise<void> {
    const current = this.rooms.get(code)?.room.settings ?? DEFAULT_SETTINGS;
    const next = { ...current, ...patch };
    if (!isValidSettings(next)) throw new RoomError('invalid_settings');
    await this.apply(
      await this.rpc('update_room_settings', {
        p_code: code,
        p_turn_seconds: next.turnSeconds,
        p_extra_shot: next.extraShotOnHit,
        p_timeout_policy: next.timeoutPolicy,
      }),
    );
  }

  async kickPlayer(code: string, _byId: string, targetId: string): Promise<void> {
    await this.apply(await this.rpc('kick_room_player', { p_code: code, p_target: targetId }));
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
    if (!parsed) return null;
    const { room, updatedAt } = parsed;
    const prev = this.rooms.get(room.code);
    if (prev && updatedAt < prev.updatedAt) return prev.room;
    this.rooms.set(room.code, parsed);

    const me = this.me;
    const inRoom = !!me && room.players.some((p) => p.player.id === me.id);
    if (prev && room.status === 'waiting') this.announce(prev.room, room);

    if (room.status === 'waiting' && inRoom) this.openChat(room.code);
    else this.closeChat(room.code);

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
        this.options.chat.postSystem(after.code, 'left', { name: p.player.displayName });
      }
    }
  }

  private openChat(code: string): void {
    if (this.chatLinks.has(code)) return;
    const { client, chat } = this.options;
    const channel = client.channel(`room:${code}`, {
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
    this.chatLinks.set(code, { channel, unbind });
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
    const updatedAt = typeof p.updatedAt === 'string' ? Date.parse(p.updatedAt) : 0;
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
      updatedAt: Number.isNaN(updatedAt) ? 0 : updatedAt,
    };
  }
}
