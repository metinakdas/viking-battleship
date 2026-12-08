import type { GameSettings } from '@/game';
import type { Player } from '@/services/auth';

export type RoomPlayer = {
  readonly player: Player;
  readonly ready: boolean;
};

export type RoomStatus = 'waiting' | 'inGame' | 'closed';

export type Room = {
  readonly code: string;
  /** Paylaşılan link: web'de https://.../room/CODE, uygulamada amiralbatti://room/CODE. */
  readonly url: string;
  readonly hostId: string;
  /** En fazla 2; ilk sıradaki kurucu. */
  readonly players: readonly RoomPlayer[];
  readonly settings: GameSettings;
  readonly status: RoomStatus;
  /** Oyun başladıysa oyun kimliği (/game/[id]). */
  readonly gameId: string | null;
};

export const ROOM_ERROR_CODES = [
  'not_found',
  'full',
  'not_host',
  'not_in_room',
  'not_ready',
  'invalid_settings',
  'rate_limited',
] as const;

export type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];

export class RoomError extends Error {
  readonly code: RoomErrorCode;
  constructor(code: RoomErrorCode) {
    super(code);
    this.name = 'RoomError';
    this.code = code;
  }
}

/** Cihazdaki sahte servis anında, sunucudaki servis ağ üzerinden yanıt verir: çağıran her zaman await eder. */
export type Awaitable<T> = T | Promise<T>;

export interface RoomService {
  createRoom(host: Player, settings?: Partial<GameSettings>): Awaitable<Room>;
  joinByCode(code: string, player: Player): Awaitable<Room>;
  getRoom(code: string): Room | null;
  leaveRoom(code: string, playerId: string): void;
  setReady(code: string, playerId: string, ready: boolean): Awaitable<void>;
  /** Yalnızca kurucu. */
  updateSettings(code: string, byId: string, patch: Partial<GameSettings>): Awaitable<void>;
  /** Yalnızca kurucu. */
  kickPlayer(code: string, byId: string, targetId: string): Awaitable<void>;
  /** Yalnızca kurucu; iki taraf da hazır olmalı. */
  startGame(code: string, byId: string): Awaitable<Room>;
  onRoomUpdate(code: string, listener: (room: Room) => void): () => void;
}

export type MatchFound = { readonly gameId: string; readonly opponent: Player };

export class MatchmakingCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'MatchmakingCancelled';
  }
}

export interface MatchmakingService {
  findRandomOpponent(me: Player): Promise<MatchFound>;
  cancel(): void;
}
