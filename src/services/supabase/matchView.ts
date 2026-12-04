/**
 * Veritabanı satırlarından (maç, kendi tahtam, hamleler) arayüzün beklediği GameSnapshot'ı kurar.
 * Saf fonksiyon: ağ yok, test edilebilir. Rakibin batmamış gemileri satırlarda zaten yoktur
 * (RLS), burada da üretilmez.
 */
import type {
  FinishReason,
  Fleet,
  GameSettings,
  Phase,
  Placement,
  PlayerView,
  Seat,
  ShipType,
  ShotRecord,
} from '@/game';
import type { Player } from '@/services/auth';
import type { ConnectionState, GameSnapshot } from '@/services/transport/types';

import type { BoardRow, MatchRow, MoveRow, StoredShip } from './rows';

export type MatchViewInput = {
  meId: string;
  match: MatchRow;
  board: BoardRow | null;
  moves: readonly MoveRow[];
  me: Player;
  opponent: Player;
  opponentConnection: ConnectionState;
  /** Rakip koptuysa hükmen galibiyetin isteneceği an. */
  reconnectEndsAt: number | null;
  /** Değişiklik sayacı (useSyncExternalStore için yeni görünüm). */
  version: number;
};

const PHASES: Record<MatchRow['status'], Phase> = {
  placing: 'placement',
  playing: 'battle',
  finished: 'finished',
};

export function seatOf(match: MatchRow, userId: string): Seat {
  return match.player1_id === userId ? 0 : 1;
}

export function settingsOf(match: MatchRow): GameSettings {
  return {
    extraShotOnHit: match.extra_shot_on_hit,
    turnSeconds: match.turn_seconds,
    timeoutPolicy: match.timeout_policy,
  };
}

export function fleetOf(ships: readonly StoredShip[]): Fleet {
  return ships.map((s) => ({
    ship: s.ship,
    orientation: s.orientation,
    origin: { row: s.origin.row, col: s.origin.col },
  }));
}

function toShot(move: MoveRow, by: Seat): ShotRecord {
  const sunk: Placement | undefined = move.sunk_ship
    ? {
        ship: move.sunk_ship.ship,
        orientation: move.sunk_ship.orientation,
        origin: { row: move.sunk_ship.origin.row, col: move.sunk_ship.origin.col },
      }
    : undefined;
  return {
    by,
    at: { row: move.y, col: move.x },
    result: move.result,
    turn: move.turn_number,
    ...(sunk ? { sunk } : {}),
    ...(move.auto ? { auto: true } : {}),
  };
}

export function buildSnapshot(input: MatchViewInput): GameSnapshot {
  const { match, meId } = input;
  const mySeat = seatOf(match, meId);
  const oppSeat: Seat = mySeat === 0 ? 1 : 0;
  const ordered = [...input.moves].sort((a, b) => a.id - b.id);
  const mine = ordered.filter((m) => m.shooter_id === meId).map((m) => toShot(m, mySeat));
  const theirs = ordered.filter((m) => m.shooter_id !== meId).map((m) => toShot(m, oppSeat));
  const sunkByMe = mine.flatMap((s) => (s.sunk ? [s.sunk] : []));
  const sunkByThem: ShipType[] = theirs.flatMap((s) => (s.sunk ? [s.sunk.ship] : []));
  const phase = PHASES[match.status];
  const turn = seatOf(match, match.current_turn);
  const ready = [match.player1_ready, match.player2_ready] as const;
  const winner: Seat | null = match.winner_id ? seatOf(match, match.winner_id) : null;

  const view: PlayerView = {
    phase,
    settings: settingsOf(match),
    mySeat,
    turn,
    isMyTurn: phase === 'battle' && match.current_turn === meId,
    turnNumber: match.turn_number,
    version: input.version,
    me: {
      playerId: meId,
      ready: ready[mySeat],
      fleet:
        input.board && input.board.ships_json.length > 0 ? fleetOf(input.board.ships_json) : null,
      incoming: theirs,
      sunk: sunkByThem,
    },
    opponent: {
      playerId: oppSeat === 0 ? match.player1_id : match.player2_id,
      ready: ready[oppSeat],
      incoming: mine,
      sunk: sunkByMe,
      // Sunucu rakibin filosunu hiçbir zaman göndermez; oyun sonunda bildiğimiz kadarını (batanlar) göster.
      revealedFleet: phase === 'finished' ? sunkByMe : null,
    },
    winner,
    finishReason: match.finish_reason as FinishReason | null,
  };

  return {
    view,
    me: input.me,
    opponent: input.opponent,
    turnEndsAt: phase === 'battle' && match.turn_ends_at ? Date.parse(match.turn_ends_at) : null,
    opponentConnection: input.opponentConnection,
    reconnectEndsAt: input.reconnectEndsAt,
  };
}
