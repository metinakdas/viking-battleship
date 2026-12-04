import { describe, expect, it } from 'vitest';

import type { Player } from '@/services/auth';

import { buildSnapshot, type MatchViewInput } from './matchView';
import type { MatchRow, MoveRow } from './rows';

const ME = '00000000-0000-0000-0000-00000000000a';
const OPP = '00000000-0000-0000-0000-00000000000b';

const player = (id: string, name: string): Player => ({
  id,
  displayName: name,
  avatar: 'algiz:red',
  isGuest: false,
});

const match = (patch: Partial<MatchRow> = {}): MatchRow => ({
  id: 'm1',
  player1_id: OPP,
  player2_id: ME,
  current_turn: OPP,
  status: 'playing',
  winner_id: null,
  finish_reason: null,
  turn_seconds: 20,
  extra_shot_on_hit: false,
  timeout_policy: 'randomShot',
  turn_number: 3,
  turn_ends_at: '2026-12-03T12:00:20.000Z',
  player1_ready: true,
  player2_ready: true,
  first_player_id: OPP,
  rematch_requested_by: null,
  rematch_match_id: null,
  created_at: '2026-12-03T12:00:00.000Z',
  updated_at: '2026-12-03T12:00:00.000Z',
  ...patch,
});

const move = (
  id: number,
  shooter: string,
  x: number,
  y: number,
  patch: Partial<MoveRow> = {},
): MoveRow => ({
  id,
  match_id: 'm1',
  shooter_id: shooter,
  x,
  y,
  result: 'miss',
  sunk_ship: null,
  auto: false,
  turn_number: id,
  created_at: '2026-12-03T12:00:00.000Z',
  ...patch,
});

const input = (patch: Partial<MatchViewInput> = {}): MatchViewInput => ({
  meId: ME,
  match: match(),
  board: {
    match_id: 'm1',
    user_id: ME,
    is_ready: true,
    ships_json: [
      {
        ship: 'sloop',
        orientation: 'vertical',
        origin: { row: 2, col: 3 },
        cells: [23, 33],
        hits: [23],
      },
    ],
  },
  moves: [
    move(2, ME, 4, 5, {
      result: 'sunk',
      sunk_ship: { ship: 'brig', orientation: 'horizontal', origin: { row: 5, col: 2 } },
    }),
    move(1, OPP, 3, 2, { result: 'hit' }),
    move(3, OPP, 9, 9, { auto: true }),
  ],
  me: player(ME, 'Ben'),
  opponent: player(OPP, 'Rakip'),
  opponentConnection: 'connected',
  reconnectEndsAt: null,
  version: 7,
  ...patch,
});

describe('buildSnapshot', () => {
  it('koltuk, sıra ve süre maç satırından gelir', () => {
    const { view, turnEndsAt } = buildSnapshot(input());
    expect(view.mySeat).toBe(1);
    expect(view.turn).toBe(0);
    expect(view.isMyTurn).toBe(false);
    expect(view.phase).toBe('battle');
    expect(view.turnNumber).toBe(3);
    expect(turnEndsAt).toBe(Date.parse('2026-12-03T12:00:20.000Z'));
  });

  it('atışları taraflara ayırır; x sütun, y satırdır', () => {
    const { view } = buildSnapshot(input());
    expect(view.opponent.incoming).toEqual([
      {
        by: 1,
        at: { row: 5, col: 4 },
        result: 'sunk',
        turn: 2,
        sunk: { ship: 'brig', orientation: 'horizontal', origin: { row: 5, col: 2 } },
      },
    ]);
    expect(view.me.incoming.map((s) => [s.at, s.result, s.auto])).toEqual([
      [{ row: 2, col: 3 }, 'hit', undefined],
      [{ row: 9, col: 9 }, 'miss', true],
    ]);
    expect(view.opponent.sunk.map((p) => p.ship)).toEqual(['brig']);
  });

  it('kendi filom tahtadan gelir; rakibin filosu savaşta asla görünmez', () => {
    const { view } = buildSnapshot(input());
    expect(view.me.fleet).toEqual([
      { ship: 'sloop', orientation: 'vertical', origin: { row: 2, col: 3 } },
    ]);
    expect(view.opponent.revealedFleet).toBeNull();
  });

  it('oyun sonunda yalnızca batırılan rakip gemileri gösterilir', () => {
    const { view } = buildSnapshot(
      input({
        match: match({
          status: 'finished',
          winner_id: OPP,
          finish_reason: 'resign',
          turn_ends_at: null,
        }),
      }),
    );
    expect(view.winner).toBe(0);
    expect(view.finishReason).toBe('resign');
    expect(view.opponent.revealedFleet?.map((p) => p.ship)).toEqual(['brig']);
  });

  it('yerleştirmede tahta boşsa filo yok; hazır bilgisi maç satırından', () => {
    const { view, turnEndsAt } = buildSnapshot(
      input({
        match: match({ status: 'placing', player1_ready: true, player2_ready: false }),
        board: { match_id: 'm1', user_id: ME, ships_json: [], is_ready: false },
        moves: [],
      }),
    );
    expect(view.phase).toBe('placement');
    expect(view.me.fleet).toBeNull();
    expect(view.me.ready).toBe(false);
    expect(view.opponent.ready).toBe(true);
    expect(turnEndsAt).toBeNull();
  });
});
