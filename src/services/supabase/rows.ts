/**
 * Veritabanı satırlarının istemci tipleri (supabase/migrations/*_init.sql ile aynı).
 * Şema değişirse burası da güncellenmeli.
 */
import type { Orientation, ShipType } from '@/game';

export type ProfileRow = {
  id: string;
  username: string;
  avatar_url: string;
  is_guest: boolean;
  wins: number;
  losses: number;
  shots: number;
  hits: number;
  created_at: string;
};

export type MatchStatus = 'placing' | 'playing' | 'finished';

export type MatchRow = {
  id: string;
  player1_id: string;
  player2_id: string;
  current_turn: string;
  status: MatchStatus;
  winner_id: string | null;
  finish_reason: 'allSunk' | 'resign' | 'disconnect' | null;
  turn_seconds: number;
  extra_shot_on_hit: boolean;
  timeout_policy: 'randomShot' | 'skipTurn';
  turn_number: number;
  turn_ends_at: string | null;
  player1_ready: boolean;
  player2_ready: boolean;
  first_player_id: string;
  rematch_requested_by: string | null;
  rematch_match_id: string | null;
  created_at: string;
  updated_at: string;
};

export type StoredShip = {
  ship: ShipType;
  orientation: Orientation;
  origin: { row: number; col: number };
  cells: number[];
  hits: number[];
};

export type BoardRow = {
  match_id: string;
  user_id: string;
  ships_json: StoredShip[];
  is_ready: boolean;
};

export type MoveRow = {
  id: number;
  match_id: string;
  shooter_id: string;
  /** Sütun (0–9). */
  x: number;
  /** Satır (0–9). */
  y: number;
  result: 'hit' | 'miss' | 'sunk';
  sunk_ship: {
    ship: ShipType;
    orientation: Orientation;
    origin: { row: number; col: number };
  } | null;
  auto: boolean;
  turn_number: number;
  created_at: string;
};

export type FriendshipRow = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted' | 'blocked';
  created_at: string;
};

export type MessageRow = {
  id: number;
  sender_id: string;
  receiver_id: string;
  content: string;
  is_read: boolean;
  created_at: string;
};

/** Sunucu fonksiyonlarının fırlattığı hata kodu ('not_your_turn' gibi); tanınmazsa 'unknown'. */
export function rpcErrorCode(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';
  return /^[a-z_]+$/.test(message) ? message : 'unknown';
}
