import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import type { Seat } from '@/game';
import type { AvatarId, Player } from '@/services/auth';
import type {
  ClientAction,
  ConnectionState,
  GameSnapshot,
  GameTransport,
  SnapshotListener,
} from '@/services/transport/types';

import { buildSnapshot, seatOf } from './matchView';
import type { RealtimeChatService } from './RealtimeChatService';
import type { OnlinePresence } from './realtime';
import { rpcErrorCode, type BoardRow, type MatchRow, type MoveRow, type ProfileRow } from './rows';

/** Nabız aralığı; sunucu 60 sn nabız almayan oyuncuyu "kopmuş" sayar. */
const HEARTBEAT_MS = 15_000;
/** Rakip kanaldan düşünce hükmen galibiyet istemeden önce beklenen süre (sunucu da doğrular). */
export const ONLINE_RECONNECT_GRACE_MS = 60_000;

export type OpenMatchOptions = {
  client: SupabaseClient;
  matchId: string;
  me: Player;
  chat: RealtimeChatService;
  presence: OnlinePresence;
};

export function profileToPlayer(row: ProfileRow): Player {
  return {
    id: row.id,
    displayName: row.username,
    avatar: row.avatar_url as AvatarId,
    isGuest: row.is_guest,
  };
}

/**
 * Gerçek çevrimiçi maç. Kurallar sunucuda (PostgreSQL fonksiyonları) uygulanır; bu sınıf yalnızca
 * istek gönderir ve Realtime'dan gelen satırlarla görünümü günceller:
 *   'match:<id>' kanalı → matches UPDATE + moves INSERT (Postgres Changes),
 *                          sohbet (Broadcast), bağlantı durumu (Presence).
 * Kaçan bildirim olursa nabızla birlikte yapılan eşitleme açığı kapatır.
 */
export class SupabaseGameTransport implements GameTransport {
  readonly seat: Seat;
  readonly channelName: string;
  private match: MatchRow;
  private board: BoardRow | null;
  private moves: MoveRow[];
  private readonly opponent: Player;
  private opponentConnection: ConnectionState = 'connected';
  private opponentGoneAt: number | null = null;
  private version = 0;
  private snapshot: GameSnapshot;
  private readonly listeners = new Set<SnapshotListener>();
  private readonly channel: RealtimeChannel;
  private readonly unbindChat: () => void;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSunkCount: number;
  private disposed = false;

  /** Maçın ilk hâlini yükler, kanala abone olur. Maç yoksa ya da oyuncusu değilsek hata. */
  static async open(options: OpenMatchOptions): Promise<SupabaseGameTransport> {
    const { client, matchId, me } = options;
    const { data: match, error } = await client
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle<MatchRow>();
    if (error || !match) throw new Error('match_not_found');
    const opponentId = match.player1_id === me.id ? match.player2_id : match.player1_id;
    const [profile, board, moves] = await Promise.all([
      client.from('profiles').select('*').eq('id', opponentId).single<ProfileRow>(),
      client
        .from('boards')
        .select('match_id,user_id,ships_json,is_ready')
        .eq('match_id', matchId)
        .eq('user_id', me.id)
        .maybeSingle<BoardRow>(),
      client.from('moves').select('*').eq('match_id', matchId).order('id').returns<MoveRow[]>(),
    ]);
    if (profile.error || !profile.data) throw new Error('match_not_found');
    return new SupabaseGameTransport(
      options,
      match,
      board.data ?? null,
      moves.data ?? [],
      profileToPlayer(profile.data),
    );
  }

  private constructor(
    private readonly options: OpenMatchOptions,
    match: MatchRow,
    board: BoardRow | null,
    moves: MoveRow[],
    opponent: Player,
  ) {
    this.match = match;
    this.board = board;
    this.moves = moves;
    this.opponent = opponent;
    this.seat = seatOf(match, options.me.id);
    this.channelName = `match:${match.id}`;
    this.lastSunkCount = moves.filter((m) => m.result === 'sunk').length;
    this.snapshot = this.build();

    const { client, chat, presence, me } = options;
    this.channel = client.channel(this.channelName, {
      config: { private: true, broadcast: { self: false }, presence: { key: me.id } },
    });
    this.channel
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${match.id}` },
        (p) => this.applyMatch(p.new as MatchRow),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'moves', filter: `match_id=eq.${match.id}` },
        (p) => this.applyMoves([p.new as MoveRow]),
      )
      // Kanalda benden başka yalnızca rakip olabilir (RLS); kimlik yükten alınmaz.
      .on('broadcast', { event: 'chat' }, ({ payload }) =>
        chat.receive(this.channelName, payload, this.opponent),
      )
      .on('presence', { event: 'sync' }, () => this.onPresence())
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void this.channel.track({ at: Date.now() });
          // Abone olana kadar kaçmış olabilecek değişiklikler.
          void this.sync();
        }
      });
    this.unbindChat = chat.bind(this.channelName, (message) => {
      void this.channel.send({ type: 'broadcast', event: 'chat', payload: message });
    });

    presence.setStatus('in_game');
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), HEARTBEAT_MS);
    void this.heartbeat();
    this.scheduleTurnTimeout();
  }

  get matchId(): string {
    return this.match.id;
  }

  getSnapshot(): GameSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** İstek sunucuya gider; sonuç Realtime ve eşitlemeyle gelir. Hatalar sunucuda doğrulanır. */
  send(action: ClientAction): string | null {
    if (this.disposed) return 'disposed';
    const { client } = this.options;
    const id = this.match.id;
    switch (action.type) {
      case 'placeFleet':
        void this.call(client.rpc('place_ships', { p_match_id: id, p_ships: action.fleet }), true);
        return null;
      case 'fire':
        if (!this.snapshot.view.isMyTurn) return 'not_your_turn';
        void this.call(
          client.rpc('make_move', { p_match_id: id, p_x: action.at.col, p_y: action.at.row }),
        );
        return null;
      case 'forfeit':
        void this.call(client.rpc('resign_match', { p_match_id: id }));
        return null;
      case 'rematch':
        void this.call(client.rpc('request_rematch', { p_match_id: id }));
        return null;
      case 'unready':
        return 'not_supported';
    }
  }

  dispose(): void {
    if (this.disposed) return;
    // Oyun ekranından çıkmak = teslim olmak (sayfa yenileme bunu çağırmaz; maça geri dönülür).
    if (this.match.status !== 'finished') {
      // supabase-js istekleri tembeldir: then() çağrılmadan gönderilmez.
      void this.options.client
        .rpc('resign_match', { p_match_id: this.match.id })
        .then(({ error }) => error && console.warn('[online]', rpcErrorCode(error)));
    }
    this.disposed = true;
    this.clearTimers();
    this.unbindChat();
    void this.options.client.removeChannel(this.channel);
    this.options.presence.setStatus('online');
    this.listeners.clear();
  }

  private async call(request: PromiseLike<{ error: unknown }>, reloadBoard = false): Promise<void> {
    const { error } = await request;
    if (error) console.warn('[online]', rpcErrorCode(error));
    await this.sync(reloadBoard);
  }

  /** Maç satırını ve son bilinen hamleden sonrakileri yeniden okur. */
  private async sync(reloadBoard = false): Promise<void> {
    if (this.disposed) return;
    const { client, me } = this.options;
    const lastId = this.moves.reduce((max, m) => Math.max(max, m.id), 0);
    const [match, moves, board] = await Promise.all([
      client.from('matches').select('*').eq('id', this.match.id).maybeSingle<MatchRow>(),
      client
        .from('moves')
        .select('*')
        .eq('match_id', this.match.id)
        .gt('id', lastId)
        .order('id')
        .returns<MoveRow[]>(),
      reloadBoard || !this.board?.is_ready
        ? client
            .from('boards')
            .select('match_id,user_id,ships_json,is_ready')
            .eq('match_id', this.match.id)
            .eq('user_id', me.id)
            .maybeSingle<BoardRow>()
        : Promise.resolve({ data: this.board }),
    ]);
    if (this.disposed) return;
    if (board.data) this.board = board.data;
    if (moves.data?.length) this.applyMoves(moves.data, false);
    if (match.data) this.applyMatch(match.data);
    else this.publish();
  }

  private applyMatch(row: MatchRow): void {
    if (row.id !== this.match.id) return;
    // Realtime bildirimi ile eşitleme yanıtı ters sırada gelebilir: eski satır yenisini ezmesin
    // (yoksa ekranda bir an eski sıra, ör. "SIRA SENDE", görünür ve atış reddedilir).
    if (isOlderMatchRow(row, this.match)) return;
    const wasPlacing = this.match.status === 'placing';
    this.match = row;
    // Yerleştirme bitince kendi tahtamın son hâli (sunucunun düzelttiği filo).
    if (wasPlacing && row.status !== 'placing' && !this.board?.is_ready) void this.sync(true);
    if (row.status === 'finished') this.clearTimers();
    else this.scheduleTurnTimeout();
    this.publish();
  }

  private applyMoves(rows: readonly MoveRow[], publish = true): void {
    const known = new Set(this.moves.map((m) => m.id));
    const fresh = rows.filter((r) => r.match_id === this.match.id && !known.has(r.id));
    if (fresh.length === 0) return;
    this.moves = [...this.moves, ...fresh].sort((a, b) => a.id - b.id);
    this.announceSunk();
    if (publish) this.publish();
  }

  /** Batan gemiler sohbete sistem mesajı olarak düşer (yalnızca bu cihazda). */
  private announceSunk(): void {
    const sunk = this.moves.filter((m) => m.result === 'sunk' && m.sunk_ship);
    for (const m of sunk.slice(this.lastSunkCount)) {
      const owner = m.shooter_id === this.options.me.id ? this.opponent : this.options.me;
      this.options.chat.postSystem(this.channelName, 'shipSunk', {
        ship: m.sunk_ship!.ship,
        name: owner.displayName,
      });
    }
    this.lastSunkCount = sunk.length;
  }

  private onPresence(): void {
    const present = Object.keys(this.channel.presenceState()).includes(this.opponent.id);
    if (present) {
      this.opponentConnection = 'connected';
      this.opponentGoneAt = null;
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    } else if (this.opponentConnection === 'connected' && this.match.status !== 'finished') {
      // Hiç görmediğimiz rakip (maç açılmadan sekmeyi kapatmış) da kopmuş sayılır.
      this.opponentConnection = 'disconnected';
      this.opponentGoneAt = Date.now();
      this.scheduleDisconnectClaim(ONLINE_RECONNECT_GRACE_MS);
    }
    this.publish();
  }

  private scheduleDisconnectClaim(ms: number): void {
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    this.disconnectTimer = setTimeout(async () => {
      this.disconnectTimer = null;
      if (this.disposed || this.opponentConnection === 'connected') return;
      const { data } = await this.options.client.rpc('claim_disconnect_win', {
        p_match_id: this.match.id,
      });
      // Sunucu rakibin nabzını hâlâ görüyorsa reddeder; biraz sonra yeniden dene.
      if (data !== true) this.scheduleDisconnectClaim(HEARTBEAT_MS);
      void this.sync();
    }, ms);
  }

  /** Tur süresi dolunca (küçük bir payla) sunucudan zaman aşımını uygulamasını iste. */
  private scheduleTurnTimeout(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    const ends = this.match.status === 'playing' && this.match.turn_ends_at;
    if (!ends) return;
    const wait = Math.max(0, Date.parse(ends) - Date.now()) + 1000;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      void this.call(this.options.client.rpc('claim_timeout', { p_match_id: this.match.id }));
    }, wait);
  }

  private async heartbeat(): Promise<void> {
    if (this.disposed || this.match.status === 'finished') return;
    await this.options.client.rpc('heartbeat', { p_match_id: this.match.id });
    await this.sync();
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    this.heartbeatTimer = null;
    this.turnTimer = null;
    this.disconnectTimer = null;
  }

  private build(): GameSnapshot {
    const me = this.options.me.id;
    const snapshot = buildSnapshot({
      meId: me,
      match: this.match,
      board: this.board,
      moves: this.moves,
      me: this.options.me,
      opponent: this.opponent,
      opponentConnection: this.match.status === 'finished' ? 'connected' : this.opponentConnection,
      reconnectEndsAt:
        this.opponentGoneAt !== null && this.match.status !== 'finished'
          ? this.opponentGoneAt + ONLINE_RECONNECT_GRACE_MS
          : null,
      version: this.version,
    });
    const requestedBy = this.match.rematch_requested_by;
    return {
      ...snapshot,
      rematch: {
        requestedBy: requestedBy === null ? null : requestedBy === me ? 'me' : 'opponent',
        gameId: this.match.rematch_match_id,
      },
    };
  }

  private publish(): void {
    if (this.disposed) return;
    this.version += 1;
    this.snapshot = this.build();
    for (const l of [...this.listeners]) l(this.snapshot);
  }
}

const STATUS_ORDER: Record<MatchRow['status'], number> = { placing: 0, playing: 1, finished: 2 };

/** Maç satırı yalnızca ileri gider: durum → tur numarası → son güncelleme. */
export function isOlderMatchRow(row: MatchRow, current: MatchRow): boolean {
  const a = STATUS_ORDER[row.status] - STATUS_ORDER[current.status];
  if (a !== 0) return a < 0;
  if (row.turn_number !== current.turn_number) return row.turn_number < current.turn_number;
  return Date.parse(row.updated_at) < Date.parse(current.updated_at);
}
