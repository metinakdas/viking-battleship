/**
 * Supabase şemasının testleri: migration gerçek PostgreSQL'de (PGlite, WASM) çalıştırılır,
 * RLS ve oyun fonksiyonları kullanıcı rolleriyle denenir. Sunucudaki atış kuralları, aynı atış
 * dizisi istemci motoruna (src/game) da oynatılarak karşılaştırılır.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  applyAction,
  createGame,
  createRng,
  randomFleet,
  type Fleet,
  type GameState,
  type Seat,
} from '@/game';

const read = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');

const STUBS = read('./supabaseStubs.sql');
/** Tüm migration'lar, Supabase'in uyguladığı sırayla (dosya adındaki zaman damgası). */
const MIGRATIONS = readdirSync(fileURLToPath(new URL('../migrations/', import.meta.url)))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => read(`../migrations/${f}`));

let db: PGlite;

type User = { id: string; guest: boolean };

/** Süper kullanıcı olarak (RLS'siz) sorgu. */
async function admin<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  await db.exec('reset role');
  return (await db.query<T>(sql, params)).rows;
}

/** Girişli kullanıcı rolüyle sorgu: auth.uid() = user.id, RLS geçerli. */
async function as<T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) {
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated', is_anonymous: user.guest });
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec('set role authenticated');
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

async function expectError(promise: Promise<unknown>, message: string | RegExp) {
  await expect(promise).rejects.toThrow(message);
}

let counter = 0;
async function signUp(username: string, opts: { guest?: boolean; avatar?: string } = {}) {
  counter += 1;
  const meta = JSON.stringify({ username, ...(opts.avatar ? { avatar: opts.avatar } : {}) });
  const rows = await admin<{ id: string }>(
    `insert into auth.users (email, is_anonymous, raw_user_meta_data)
     values ($1, $2, $3::jsonb) returning id`,
    [opts.guest ? null : `user${counter}@test.dev`, opts.guest ?? false, meta],
  );
  return { id: rows[0]!.id, guest: opts.guest ?? false } satisfies User;
}

async function profile(user: User) {
  const rows = await admin<{
    username: string;
    avatar_url: string;
    is_guest: boolean;
    wins: number;
    losses: number;
    shots: number;
    hits: number;
  }>('select * from public.profiles where id = $1', [user.id]);
  return rows[0]!;
}

type MatchRow = {
  id: string;
  player1_id: string;
  player2_id: string;
  current_turn: string;
  status: string;
  winner_id: string | null;
  finish_reason: string | null;
  turn_number: number;
  turn_ends_at: string | null;
  player1_ready: boolean;
  player2_ready: boolean;
  rematch_match_id: string | null;
};

async function match(id: string) {
  return (await admin<MatchRow>('select * from public.matches where id = $1', [id]))[0]!;
}

/** İki oyuncuyu find_match ile eşleştirir; ilk çağıran (a) player1 olur ve ilk ateş eder. */
async function pair(a: User, b: User) {
  const first = await as<{ r: { status: string } }>(a, 'select public.find_match() as r');
  expect(first[0]!.r.status).toBe('queued');
  const second = await as<{ r: { status: string; match_id: string } }>(
    b,
    'select public.find_match() as r',
  );
  expect(second[0]!.r.status).toBe('matched');
  return second[0]!.r.match_id;
}

async function place(user: User, matchId: string, fleet: unknown) {
  await as(user, 'select public.place_ships($1, $2::jsonb)', [matchId, JSON.stringify(fleet)]);
}

async function fire(user: User, matchId: string, x: number, y: number) {
  const rows = await as<{ r: { result: string; sunk_ship: unknown; finished: boolean } }>(
    user,
    'select public.make_move($1, $2, $3) as r',
    [matchId, x, y],
  );
  return rows[0]!.r;
}

const FLEET_A: Fleet = [
  { ship: 'galleon', origin: { row: 0, col: 0 }, orientation: 'horizontal' },
  { ship: 'frigate', origin: { row: 2, col: 0 }, orientation: 'horizontal' },
  { ship: 'corvette', origin: { row: 4, col: 0 }, orientation: 'horizontal' },
  { ship: 'brig', origin: { row: 6, col: 0 }, orientation: 'horizontal' },
  { ship: 'sloop', origin: { row: 8, col: 0 }, orientation: 'horizontal' },
];

/** FLEET_A'nın tüm gemi hücreleri (x = sütun, y = satır). */
const FLEET_A_CELLS = FLEET_A.flatMap((p) => {
  const size = { galleon: 5, frigate: 4, corvette: 3, brig: 3, sloop: 2 }[p.ship];
  return Array.from({ length: size }, (_, i) => ({ x: p.origin.col + i, y: p.origin.row }));
});

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(STUBS);
  for (const sql of MIGRATIONS) await db.exec(sql);
}, 60_000);

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await admin('delete from auth.users');
});

describe('profiller', () => {
  it("kayıtta profil açılır; ad ve avatar metadata'dan gelir", async () => {
    const u = await signUp('Kızıl Ragnar', { avatar: 'tiwaz:gold' });
    expect(await profile(u)).toMatchObject({
      username: 'Kızıl Ragnar',
      avatar_url: 'tiwaz:gold',
      is_guest: false,
      wins: 0,
    });
  });

  it('Türkçe ve İskandinav harfleri kabul edilir', async () => {
    for (const name of ['Freydís', 'Gunnhild_9', 'Çağrı-Şen', 'İlkay Öz']) {
      const rows = await admin<{ ok: boolean }>('select public.is_valid_username($1) as ok', [
        name,
      ]);
      expect(rows[0]!.ok, name).toBe(true);
    }
    for (const name of ['ab', 'a'.repeat(17), 'kötü!ad', 'iki  boşluk', ' baş']) {
      const rows = await admin<{ ok: boolean }>('select public.is_valid_username($1) as ok', [
        name,
      ]);
      expect(rows[0]!.ok, name).toBe(false);
    }
  });

  it('adlar büyük/küçük harf duyarsız benzersizdir; yazılan ad sessizce değişmez', async () => {
    await signUp('Björn');
    await expectError(signUp('björn'), 'name_taken');
    const g1 = await signUp('Demir Ulf', { guest: true });
    await expectError(signUp('Demir Ulf', { guest: true }), 'name_taken');
    expect(await profile(g1)).toMatchObject({ username: 'Demir Ulf', is_guest: true });
    // Reddedilen kayıtta kullanıcı da oluşmaz.
    expect(await admin('select id from auth.users')).toHaveLength(2);
  });

  it('geçersiz ad gelirse "Kaptan" kullanılır', async () => {
    const u = await signUp('x');
    expect((await profile(u)).username).toBe('Kaptan');
  });

  it('is_username_available misafirleri de sayar ve adı normalleştirir', async () => {
    const u = await signUp('Astrid');
    await signUp('Leif', { guest: true });
    const check = async (name: string) =>
      (await as<{ ok: boolean }>(u, 'select public.is_username_available($1) as ok', [name]))[0]!
        .ok;
    expect(await check('  astrid ')).toBe(true); // kendi adı
    const other = await signUp('Sigrid');
    const checkOther = async (name: string) =>
      (
        await as<{ ok: boolean }>(other, 'select public.is_username_available($1) as ok', [name])
      )[0]!.ok;
    expect(await checkOther('ASTRID')).toBe(false);
    expect(await checkOther('Leif')).toBe(false);
    expect(await checkOther('Leifur')).toBe(true);
  });

  it('misafir hesaba yükseltilir; kimlik ve istatistik korunur', async () => {
    const g = await signUp('Buz Ylva', { guest: true });
    await admin('update public.profiles set wins = 3 where id = $1', [g.id]);
    await expectError(as(g, 'select public.upgrade_profile($1)', ['Ylva']), 'not_upgraded');
    // supabase.auth.updateUser({ email, password }) sonrası:
    await admin(`update auth.users set is_anonymous = false, email = 'y@test.dev' where id = $1`, [
      g.id,
    ]);
    const upgraded = { ...g, guest: false };
    await as(upgraded, 'select public.upgrade_profile($1)', ['Ylva']);
    expect(await profile(g)).toMatchObject({ username: 'Ylva', is_guest: false, wins: 3 });
  });

  it('kullanıcı istatistiklerini ve adını doğrudan değiştiremez', async () => {
    const u = await signUp('Harald');
    await expectError(
      as(u, 'update public.profiles set wins = 99 where id = $1', [u.id]),
      /permission denied/,
    );
    await expectError(
      as(u, `update public.profiles set username = 'Hile' where id = $1`, [u.id]),
      /permission denied/,
    );
    await as(u, `update public.profiles set avatar_url = 'fehu:blue' where id = $1`, [u.id]);
    expect((await profile(u)).avatar_url).toBe('fehu:blue');
  });

  it('anon rol profilleri listeleyemez (keep-alive boş liste alır)', async () => {
    await signUp('Ingrid');
    await db.exec('set role anon');
    const rows = (await db.query('select id from public.profiles limit 1')).rows;
    await db.exec('reset role');
    expect(rows).toEqual([]);
  });
});

describe('maç bulma', () => {
  it('ilk oyuncu sıraya girer, ikincisi eşleşir ve maç kurulur', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const id = await pair(a, b);
    const m = await match(id);
    expect(m).toMatchObject({
      player1_id: a.id,
      player2_id: b.id,
      current_turn: a.id,
      status: 'placing',
    });
    expect(await admin('select * from public.matchmaking_queue')).toEqual([]);
    expect(await admin('select user_id from public.boards where match_id = $1', [id])).toHaveLength(
      2,
    );
  });

  it('yarım maçı olan oyuncu aynı maça döner', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const id = await pair(a, b);
    const again = await as<{ r: { status: string; match_id: string } }>(
      a,
      'select public.find_match() as r',
    );
    expect(again[0]!.r).toEqual({ status: 'matched', match_id: id });
  });

  it('bayat sıra kaydıyla eşleşilmez', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    await as(a, 'select public.find_match()');
    await admin(`update public.matchmaking_queue set joined_at = now() - interval '5 minutes'`);
    const r = await as<{ r: { status: string } }>(b, 'select public.find_match() as r');
    expect(r[0]!.r.status).toBe('queued');
  });

  it('leave_queue sıradan çıkarır; sıraya doğrudan yazılamaz', async () => {
    const a = await signUp('Alfa');
    await as(a, 'select public.find_match()');
    await as(a, 'select public.leave_queue()');
    expect(await admin('select * from public.matchmaking_queue')).toEqual([]);
    await expectError(
      as(a, 'insert into public.matchmaking_queue (user_id) values ($1)', [a.id]),
      /permission denied/,
    );
  });
});

describe('gemi yerleştirme', () => {
  let a: User;
  let b: User;
  let id: string;
  beforeEach(async () => {
    a = await signUp('Alfa');
    b = await signUp('Beta');
    id = await pair(a, b);
  });

  const shifted = (i: number, patch: object) =>
    FLEET_A.map((p, j) => (j === i ? { ...p, ...patch } : p));

  it.each([
    ['eksik gemi', FLEET_A.slice(0, 4)],
    ['aynı gemi iki kez', [...FLEET_A.slice(0, 4), FLEET_A[0]]],
    ['tahta dışı', shifted(0, { origin: { row: 0, col: 6 } })],
    ['üst üste', shifted(1, { origin: { row: 0, col: 0 } })],
    ['yan yana değiyor', shifted(1, { origin: { row: 1, col: 0 } })],
    ['çapraz değiyor', shifted(1, { origin: { row: 1, col: 5 } })],
    ['kesirli koordinat', shifted(4, { origin: { row: 8.5, col: 0 } })],
    ['dev koordinat', shifted(4, { origin: { row: 1e12, col: 0 } })],
    ['bilinmeyen gemi', shifted(4, { ship: 'submarine' })],
    ['yanlış yön', shifted(4, { orientation: 'diagonal' })],
    ['dizi değil', { ships: FLEET_A }],
  ])('%s → invalid_fleet', async (_name, fleet) => {
    await expectError(place(a, id, fleet), 'invalid_fleet');
  });

  it('geçerli filo kabul edilir; ikinci kez yerleştirilemez', async () => {
    await place(a, id, FLEET_A);
    expect((await match(id)).player1_ready).toBe(true);
    expect((await match(id)).status).toBe('placing');
    await expectError(place(a, id, FLEET_A), 'already_ready');
  });

  it('iki taraf hazır olunca savaş başlar, sıra ilk oyuncuda', async () => {
    await place(a, id, FLEET_A);
    await place(b, id, FLEET_A);
    const m = await match(id);
    expect(m.status).toBe('playing');
    expect(m.current_turn).toBe(a.id);
    expect(m.turn_ends_at).not.toBeNull();
  });

  it('maçta olmayan oyuncu yerleştiremez', async () => {
    const c = await signUp('Gama');
    await expectError(place(c, id, FLEET_A), 'not_in_match');
  });

  it('RLS: rakibin tahtası hiçbir koşulda okunamaz; tahtaya doğrudan yazılamaz', async () => {
    await place(a, id, FLEET_A);
    await place(b, id, FLEET_A);
    const seen = await as<{ user_id: string }>(b, 'select user_id, ships_json from public.boards');
    expect(seen.map((r) => r.user_id)).toEqual([b.id]);
    await expectError(
      as(b, `update public.boards set ships_json = '[]' where user_id = $1`, [b.id]),
      /permission denied/,
    );
    // Oyun bittikten sonra da kapalı.
    await as(a, 'select public.resign_match($1)', [id]);
    const after = await as<{ user_id: string }>(b, 'select user_id from public.boards');
    expect(after.map((r) => r.user_id)).toEqual([b.id]);
  });
});

describe('atış', () => {
  let a: User;
  let b: User;
  let id: string;
  beforeEach(async () => {
    a = await signUp('Alfa');
    b = await signUp('Beta');
    id = await pair(a, b);
    await place(a, id, FLEET_A);
    await place(b, id, FLEET_A);
  });

  it('sıra, sınır ve tekrar atış sunucuda doğrulanır', async () => {
    await expectError(fire(b, id, 0, 0), 'not_your_turn');
    await expectError(fire(a, id, 10, 0), 'out_of_bounds');
    expect((await fire(a, id, 9, 9)).result).toBe('miss');
    expect((await match(id)).current_turn).toBe(b.id);
    await fire(b, id, 9, 9);
    await expectError(fire(a, id, 9, 9), 'already_fired');
  });

  it('isabet, batırma ve oyun sonu; istatistikler yazılır', async () => {
    const r1 = await fire(a, id, 0, 8); // sloop
    expect(r1.result).toBe('hit');
    await fire(b, id, 9, 9);
    const r2 = await fire(a, id, 1, 8);
    expect(r2.result).toBe('sunk');
    expect(r2.sunk_ship).toEqual({
      ship: 'sloop',
      orientation: 'horizontal',
      origin: { row: 8, col: 0 },
    });

    // a tüm gemileri batırana kadar; b hep ıskalar.
    const misses = Array.from({ length: 40 }, (_, i) => ({ x: 9, y: i % 10 })).filter(
      (c, i, all) => all.findIndex((o) => o.x === c.x && o.y === c.y) === i,
    );
    const bMisses = [
      ...misses,
      ...Array.from({ length: 10 }, (_, y) => ({ x: 8, y })),
      ...Array.from({ length: 10 }, (_, y) => ({ x: 7, y })),
    ].filter((c) => !(c.x === 9 && c.y === 9));
    let bi = 0;
    for (const c of FLEET_A_CELLS.filter((c) => c.y !== 8)) {
      await fire(b, id, bMisses[bi]!.x, bMisses[bi]!.y);
      bi += 1;
      const r = await fire(a, id, c.x, c.y);
      expect(r.result).not.toBe('miss');
    }
    const m = await match(id);
    expect(m).toMatchObject({ status: 'finished', winner_id: a.id, finish_reason: 'allSunk' });
    expect(m.turn_ends_at).toBeNull();
    expect(await profile(a)).toMatchObject({ wins: 1, losses: 0, shots: 17, hits: 17 });
    expect(await profile(b)).toMatchObject({ wins: 0, losses: 1, hits: 0 });
    await expectError(fire(b, id, 0, 0), 'wrong_phase');
  });

  it('RLS: hamleler yalnızca make_move ile yazılır; maçı yalnızca oyuncular görür', async () => {
    await expectError(
      as(
        a,
        `insert into public.moves (match_id, shooter_id, x, y, result, turn_number)
             values ($1, $2, 0, 0, 'hit', 1)`,
        [id, a.id],
      ),
      /permission denied/,
    );
    await expectError(
      as(a, `update public.matches set winner_id = $2 where id = $1`, [id, a.id]),
      /permission denied/,
    );
    await fire(a, id, 9, 9);
    const c = await signUp('Gama');
    expect(await as(c, 'select * from public.matches')).toEqual([]);
    expect(await as(c, 'select * from public.moves')).toEqual([]);
    expect(await as(b, 'select x, y, result from public.moves')).toEqual([
      { x: 9, y: 9, result: 'miss' },
    ]);
  });

  it('tur süresi: dolmadan claim_timeout bir şey yapmaz, dolunca rastgele atış', async () => {
    const early = await as<{ r: unknown }>(b, 'select public.claim_timeout($1) as r', [id]);
    expect(early[0]!.r).toBeNull();
    await admin(
      `update public.matches set turn_ends_at = now() - interval '1 second' where id = $1`,
      [id],
    );
    const late = await as<{ r: { auto: boolean } }>(b, 'select public.claim_timeout($1) as r', [
      id,
    ]);
    expect(late[0]!.r.auto).toBe(true);
    const moves = await admin<{ shooter_id: string; auto: boolean }>(
      'select shooter_id, auto from public.moves where match_id = $1',
      [id],
    );
    expect(moves).toEqual([{ shooter_id: a.id, auto: true }]);
  });

  it('isabette tekrar ateş açıkken süre dolunca atılan isabet de sırayı geçirir', async () => {
    // A'nın gemileri her satırın başında: rastgele atış isabet edene kadar dene.
    await admin(`update public.matches set extra_shot_on_hit = true where id = $1`, [id]);
    let autoHit = false;
    for (let i = 0; i < 80 && !autoHit; i++) {
      const before = await match(id);
      if (before.status !== 'playing') break;
      await admin(
        `update public.matches set turn_ends_at = now() - interval '1 second' where id = $1`,
        [id],
      );
      const other = before.current_turn === a.id ? b : a;
      const r = (
        await as<{ r: { result: string; finished: boolean } }>(
          other,
          'select public.claim_timeout($1) as r',
          [id],
        )
      )[0]!.r;
      if (r.result !== 'miss' && !r.finished) {
        autoHit = true;
        const after = await match(id);
        expect(after.current_turn).not.toBe(before.current_turn);
        expect(after.turn_number).toBe(before.turn_number + 1);
        expect(new Date(after.turn_ends_at!).getTime()).toBeGreaterThan(Date.now());
      }
    }
    expect(autoHit).toBe(true);
  });

  it('skipTurn politikasında süre dolunca sıra geçer', async () => {
    await admin(
      `update public.matches set timeout_policy = 'skipTurn', turn_ends_at = now() - interval '1 second'
       where id = $1`,
      [id],
    );
    await as(b, 'select public.claim_timeout($1)', [id]);
    const m = await match(id);
    expect(m.current_turn).toBe(b.id);
    expect(m.turn_number).toBe(2);
  });

  it('teslim olma ve bağlantı kopması', async () => {
    // Tek atış yapılmadan biten maç istatistiğe yazılmaz; burada maç başlamış olsun.
    await fire(a, id, 9, 9);
    expect(
      (await as<{ r: boolean }>(b, 'select public.claim_disconnect_win($1) as r', [id]))[0]!.r,
    ).toBe(false);
    await admin(
      `update public.boards set last_seen_at = now() - interval '2 minutes' where user_id = $1`,
      [a.id],
    );
    expect(
      (await as<{ r: boolean }>(b, 'select public.claim_disconnect_win($1) as r', [id]))[0]!.r,
    ).toBe(true);
    expect(await match(id)).toMatchObject({ winner_id: b.id, finish_reason: 'disconnect' });
    expect((await profile(a)).losses).toBe(1);
  });

  it('teslim olan kaybeder', async () => {
    await as(b, 'select public.resign_match($1)', [id]);
    expect(await match(id)).toMatchObject({ winner_id: a.id, finish_reason: 'resign' });
  });

  it('rövanş iki taraf isteyince açılır, ilk atış diğer oyuncuya geçer', async () => {
    await as(b, 'select public.resign_match($1)', [id]);
    const first = await as<{ r: string | null }>(a, 'select public.request_rematch($1) as r', [id]);
    expect(first[0]!.r).toBeNull();
    const second = await as<{ r: string }>(b, 'select public.request_rematch($1) as r', [id]);
    const next = await match(second[0]!.r);
    expect(next).toMatchObject({ status: 'placing', current_turn: b.id, player1_id: b.id });
    expect((await match(id)).rematch_match_id).toBe(next.id);
  });
});

describe('istemci motoruyla birebir aynı kurallar', () => {
  /**
   * Rastgele filolar ve rastgele atış sırasıyla aynı oyun hem motorda hem veritabanında oynanır;
   * her atışın sonucu, batan gemi, sıra ve kazanan karşılaştırılır.
   */
  async function playBoth(seed: number, extraShotOnHit: boolean) {
    const a = await signUp(`Alfa${seed}`);
    const b = await signUp(`Beta${seed}`);
    const id = await pair(a, b);
    await admin('update public.matches set extra_shot_on_hit = $2 where id = $1', [
      id,
      extraShotOnHit,
    ]);
    const fleets = [randomFleet(seed * 2 + 1), randomFleet(seed * 2 + 2)] as const;
    await place(a, id, fleets[0]);
    await place(b, id, fleets[1]);

    let state: GameState = createGame({ seed, settings: { extraShotOnHit, turnSeconds: 0 } });
    state = applyAction(state, { type: 'join', seat: 0, playerId: a.id });
    state = applyAction(state, { type: 'join', seat: 1, playerId: b.id });
    state = applyAction(state, { type: 'startPlacement' });
    state = applyAction(state, { type: 'placeFleet', seat: 0, fleet: fleets[0] });
    state = applyAction(state, { type: 'placeFleet', seat: 1, fleet: fleets[1] });

    const rng = createRng(`order:${seed}`);
    const orders = [0, 1].map(() =>
      rng.shuffle(Array.from({ length: 100 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10) }))),
    );
    const next = [0, 0];
    const users = [a, b];
    while (state.phase === 'battle') {
      const seat = state.turn as Seat;
      const cell = orders[seat]![next[seat]!]!;
      next[seat]! += 1;
      state = applyAction(state, { type: 'fire', seat, at: { row: cell.y, col: cell.x } });
      const expected = state.shots[state.shots.length - 1]!;
      const got = await fire(users[seat]!, id, cell.x, cell.y);
      expect(got.result).toBe(expected.result);
      expect(got.sunk_ship ?? undefined).toEqual(expected.sunk);
      const m = await match(id);
      expect(m.turn_number).toBe(state.turnNumber);
      if (state.phase === 'battle') expect(m.current_turn).toBe(users[state.turn]!.id);
    }
    const m = await match(id);
    expect(m.status).toBe('finished');
    expect(m.winner_id).toBe(users[state.winner!]!.id);
  }

  it.each([1, 2, 3])(
    'tohum %i, isabette tekrar atış kapalı',
    async (seed) => {
      await playBoth(seed, false);
    },
    60_000,
  );

  it.each([4, 5])(
    'tohum %i, isabette tekrar atış açık',
    async (seed) => {
      await playBoth(seed, true);
    },
    60_000,
  );
});

describe('arkadaşlık ve mesajlar', () => {
  let a: User;
  let b: User;
  beforeEach(async () => {
    a = await signUp('Astrid');
    b = await signUp('Bjorn');
  });

  const send = (from: User, to: User, content: string) =>
    as(from, 'insert into public.messages (receiver_id, content) values ($1, $2)', [
      to.id,
      content,
    ]);

  it('istek → kabul → mesaj → okundu', async () => {
    await expectError(send(a, b, 'merhaba'), /row-level security/);
    const req = await as<{ r: { id: string; status: string } }>(
      a,
      'select to_jsonb(public.send_friend_request($1)) as r',
      ['bjorn'],
    );
    expect(req[0]!.r.status).toBe('pending');
    await expectError(
      as(a, 'select public.respond_friend_request($1, true)', [req[0]!.r.id]),
      'request_not_found',
    );
    await as(b, 'select public.respond_friend_request($1, true)', [req[0]!.r.id]);

    await send(a, b, 'merhaba');
    const inbox = await as<{ id: number; sender_id: string; is_read: boolean }>(
      b,
      'select id, sender_id, is_read from public.messages',
    );
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ sender_id: a.id, is_read: false });

    // Gönderen okundu işaretleyemez; alıcı işaretler.
    await as(a, 'update public.messages set is_read = true');
    expect(
      (await admin<{ is_read: boolean }>('select is_read from public.messages'))[0]!.is_read,
    ).toBe(false);
    await as(b, 'update public.messages set is_read = true');
    expect(
      (await admin<{ is_read: boolean }>('select is_read from public.messages'))[0]!.is_read,
    ).toBe(true);

    // Başkası adına mesaj yazılamaz, üçüncü kişi okuyamaz.
    await expectError(
      as(a, 'insert into public.messages (sender_id, receiver_id, content) values ($1, $2, $3)', [
        b.id,
        a.id,
        'sahte',
      ]),
      /permission denied/,
    );
    const c = await signUp('Gama');
    expect(await as(c, 'select * from public.messages')).toEqual([]);
  });

  it('karşılıklı istek otomatik kabul olur', async () => {
    await as(a, 'select public.send_friend_request($1)', ['Bjorn']);
    await as(b, 'select public.send_friend_request($1)', ['Astrid']);
    expect(await admin('select status from public.friendships')).toEqual([{ status: 'accepted' }]);
  });

  it('engellenen kişi engeli görmez ve mesaj atamaz', async () => {
    await as(a, 'select public.send_friend_request($1)', ['Bjorn']);
    const id = (await admin<{ id: string }>('select id from public.friendships'))[0]!.id;
    await as(b, 'select public.respond_friend_request($1, true)', [id]);
    await as(a, 'select public.block_user($1)', [b.id]);
    expect(await as(b, 'select * from public.friendships')).toEqual([]);
    expect(await as(a, 'select status from public.friendships')).toEqual([{ status: 'blocked' }]);
    await expectError(send(b, a, 'selam'), /row-level security/);
    // Engellenen tekrar istek atınca hiçbir şey değişmez.
    await as(b, 'select public.send_friend_request($1)', ['Astrid']);
    expect(await admin('select status from public.friendships')).toEqual([{ status: 'blocked' }]);
    // Engelleyen kaldırabilir.
    await as(a, 'select public.remove_friendship($1)', [b.id]);
    expect(await admin('select * from public.friendships')).toEqual([]);
  });

  it('her arkadaşlık değişikliği iki tarafın kanalına bildirilir (silme dahil)', async () => {
    const notified = async () => {
      const rows = await admin<{ topic: string }>(
        `select topic from realtime.messages where event = 'friendship' order by id`,
      );
      await admin('delete from realtime.messages');
      return rows.map((r) => r.topic).sort();
    };
    const both = [`user:${a.id}`, `user:${b.id}`].sort();
    await admin('delete from realtime.messages');

    await as(a, 'select public.send_friend_request($1)', ['Bjorn']);
    expect(await notified()).toEqual(both);
    const id = (await admin<{ id: string }>('select id from public.friendships'))[0]!.id;
    await as(b, 'select public.respond_friend_request($1, false)', [id]); // reddet = silme
    expect(await notified()).toEqual(both);

    await as(a, 'select public.send_friend_request($1)', ['Bjorn']);
    await as(b, 'select public.send_friend_request($1)', ['Astrid']); // kabul = güncelleme
    await notified();
    await as(b, 'select public.remove_friendship($1)', [a.id]);
    expect(await notified()).toEqual(both);

    // Engel: silme yok, yalnızca ekleme; yine de engellenen taraf listesini tazelemeli.
    await as(a, 'select public.block_user($1)', [b.id]);
    expect(await notified()).toEqual(both);
    // Bildirim yükü boştur: engel kaydı yayınla sızmaz.
    await as(a, 'select public.remove_friendship($1)', [b.id]);
    expect(await admin(`select distinct payload from realtime.messages`)).toEqual([
      { payload: {} },
    ]);
  });

  it('misafir arkadaşlık ve özel mesaj kullanamaz', async () => {
    const g = await signUp('Misafir', { guest: true });
    await expectError(
      as(g, 'select public.send_friend_request($1)', ['Astrid']),
      'account_required',
    );
    await expectError(
      as(a, 'select public.send_friend_request($1)', ['Misafir']),
      'user_not_found',
    );
  });

  it('tablolara doğrudan yazılamaz', async () => {
    await expectError(
      as(
        a,
        `insert into public.friendships (requester_id, addressee_id, status)
             values ($1, $2, 'accepted')`,
        [a.id, b.id],
      ),
      /permission denied/,
    );
  });
});

describe('realtime kanal yetkisi', () => {
  it('maç kanalına yalnızca oyuncular, "online" kanalına girişli herkes', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const id = await pair(a, b);
    const can = async (u: User, topic: string) =>
      (await as<{ ok: boolean }>(u, 'select public.can_use_realtime_topic($1) as ok', [topic]))[0]!
        .ok;
    expect(await can(a, `match:${id}`)).toBe(true);
    expect(await can(c, `match:${id}`)).toBe(false);
    expect(await can(c, 'match:bozuk')).toBe(false);
    expect(await can(c, 'online')).toBe(true);
    expect(await can(c, `user:${c.id}`)).toBe(true);
    expect(await can(c, `user:${a.id}`)).toBe(false);
    expect(await can(c, 'baska')).toBe(false);
  });
});

describe('oda kodu', () => {
  type RoomJson = {
    code: string;
    hostId: string;
    status: string;
    gameId: string | null;
    settings: { turnSeconds: number; extraShotOnHit: boolean; timeoutPolicy: string };
    players: { player: { id: string; displayName: string }; ready: boolean }[];
  };
  const call = async (u: User, sql: string, params: unknown[] = []) =>
    (await as<{ r: RoomJson }>(u, `select ${sql} as r`, params))[0]!.r;
  const create = (u: User, turn = 30) =>
    call(u, `public.create_room($1, false, 'randomShot')`, [turn]);
  const join = (u: User, code: string) => call(u, 'public.join_room($1)', [code]);
  const ready = (u: User, code: string, on = true) =>
    call(u, 'public.set_room_ready($1, $2)', [code, on]);

  it('kurucu oda açar, arkadaşı başka oturumdan kodla girer (bot yok)', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const room = await create(a, 60);
    expect(room.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(room).toMatchObject({ hostId: a.id, status: 'waiting', gameId: null });
    expect(room.settings).toEqual({
      turnSeconds: 60,
      extraShotOnHit: false,
      timeoutPolicy: 'randomShot',
    });
    expect(room.players.map((p) => p.player.id)).toEqual([a.id]);

    // Küçük harf / boşlukla yazılan kod da bulunur.
    const joined = await join(b, ` ${room.code.toLowerCase()} `);
    expect(joined.players.map((p) => p.player.displayName)).toEqual(['Alfa', 'Beta']);
    // Değişiklik iki oyuncunun kanalına odanın son hâliyle gider.
    const sent = await admin<{ topic: string; payload: RoomJson }>(
      `select topic, payload from realtime.messages where event = 'room' order by id`,
    );
    expect(sent.map((m) => m.topic).sort()).toEqual([`user:${a.id}`, `user:${b.id}`].sort());
    expect(sent[0]!.payload.players).toHaveLength(2);
    // Yenileyen üye aynı odayı alır.
    expect((await join(a, room.code)).players).toHaveLength(2);
    await admin('delete from realtime.messages');
  });

  it('yanlış kod, dolu oda, atılan oyuncu', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const { code } = await create(a);
    await expectError(join(c, 'ZZZZZ9'), /not_found/);
    await join(b, code);
    await expectError(join(c, code), /full/);
    await expectError(call(b, 'public.kick_room_player($1, $2)', [code, a.id]), /not_host/);
    const after = await call(a, 'public.kick_room_player($1, $2)', [code, b.id]);
    expect(after.players).toHaveLength(1);
    await expectError(join(b, code), /not_found/);
    await join(c, code);
    await admin('delete from realtime.messages');
  });

  it('ayar yalnızca kurucuda, hazırlar sıfırlanır; başlatınca maç oda ayarlarıyla açılır', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const { code } = await create(a);
    await join(b, code);
    await ready(a, code);
    await expectError(
      call(b, `public.update_room_settings($1, 15, true, 'skipTurn')`, [code]),
      /not_host/,
    );
    await expectError(
      call(a, `public.update_room_settings($1, -1, true, 'skipTurn')`, [code]),
      /invalid_settings/,
    );
    const patched = await call(a, `public.update_room_settings($1, 15, true, 'skipTurn')`, [code]);
    expect(patched.players.every((p) => !p.ready)).toBe(true);
    await expectError(call(a, 'public.start_room_game($1)', [code]), /not_ready/);
    await ready(a, code);
    await ready(b, code);
    await expectError(call(b, 'public.start_room_game($1)', [code]), /not_host/);
    const started = await call(a, 'public.start_room_game($1)', [code]);
    expect(started.status).toBe('inGame');
    const m = (
      await admin<
        MatchRow & { turn_seconds: number; extra_shot_on_hit: boolean; timeout_policy: string }
      >('select * from public.matches where id = $1', [started.gameId])
    )[0]!;
    expect([m.player1_id, m.player2_id].sort()).toEqual([a.id, b.id].sort());
    expect(m).toMatchObject({
      turn_seconds: 15,
      extra_shot_on_hit: true,
      timeout_policy: 'skipTurn',
    });
    // İki oyuncu da maç kanalına girebilir; oda artık yeni katılıma kapalı.
    const c = await signUp('Gama');
    await expectError(join(c, code), /not_found/);
    expect((await join(b, code)).gameId).toBe(started.gameId);
    await admin('delete from realtime.messages');
  });

  it('kurucu çıkınca oda kapanır; misafir çıkınca yer boşalır; sohbet kanalı yalnızca üyelere', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const { code } = await create(a);
    await join(b, code);
    const can = async (u: User, topic: string) =>
      (await as<{ ok: boolean }>(u, 'select public.can_use_realtime_topic($1) as ok', [topic]))[0]!
        .ok;
    // Sohbet kanalı o anki misafire özel: eski misafirin kanalı geçersiz olur.
    expect(await can(b, `room:${code}:${b.id}`)).toBe(true);
    expect(await can(a, `room:${code}:${b.id}`)).toBe(true);
    expect(await can(c, `room:${code}:${b.id}`)).toBe(false);
    expect(await can(b, `room:${code}`)).toBe(false);
    await as(b, 'select public.leave_room($1)', [code]);
    expect(await can(b, `room:${code}:${b.id}`)).toBe(false);
    expect((await join(a, code)).players).toHaveLength(1);
    await join(b, code);
    await as(a, 'select public.leave_room($1)', [code]);
    await expectError(join(b, code), /not_found/);
    await expectError(ready(a, code), /not_found/);
    // Kapanma bildirimi misafire de gider.
    const last = await admin<{ topic: string; payload: RoomJson }>(
      `select topic, payload from realtime.messages where event = 'room' and topic = $1
       order by id desc limit 1`,
      [`user:${b.id}`],
    );
    expect(last[0]!.payload).toMatchObject({ status: 'closed', players: [] });
    await admin('delete from realtime.messages');
  });

  it('nabız: hayalet misafirin yeri boşalır, kaybolan kurucunun odası kapanır', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const { code } = await create(a);
    await join(b, code);
    await admin('delete from realtime.messages');
    // Nabız (üyenin join_room çağrısı) bildirim üretmez, sürüm değişmez.
    const v = (await join(a, code)) as RoomJson & { version: number };
    expect((await join(b, code)) as RoomJson & { version: number }).toMatchObject({
      version: v.version,
    });
    expect(await admin(`select 1 from realtime.messages where event = 'room'`)).toHaveLength(0);
    // Misafir 90 sn'dir görünmüyor: yeni gelen yerini alabilir.
    await admin(
      `update public.rooms set guest_seen_at = now() - interval '91 seconds' where code = $1`,
      [code],
    );
    const taken = (await join(c, code)) as RoomJson & { version: number };
    expect(taken.players.map((p) => p.player.id)).toEqual([a.id, c.id]);
    expect(taken.version).toBeGreaterThan(v.version);
    // Kurucunun nabzı da hayalet misafiri çıkarır.
    await admin(
      `update public.rooms set guest_seen_at = now() - interval '91 seconds' where code = $1`,
      [code],
    );
    expect((await join(a, code)).players).toHaveLength(1);
    // Kurucu 2 dk'dır görünmüyor: oda kapanmış sayılır.
    await join(b, code);
    await admin(
      `update public.rooms set host_seen_at = now() - interval '3 minutes' where code = $1`,
      [code],
    );
    await expectError(join(b, code), /not_found/);
    await admin('delete from realtime.messages');
  });

  it('değişmeyen hazır/ayar yazılmaz; oda işlemleri hız sınırlı', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const { code } = await create(a);
    await join(b, code);
    await ready(b, code);
    await admin('delete from realtime.messages');
    await ready(b, code);
    await call(a, `public.update_room_settings($1, 30, false, 'randomShot')`, [code]);
    expect(await admin(`select 1 from realtime.messages where event = 'room'`)).toHaveLength(0);
    // Sınır dakikada 60 çağrı (değişmeyen çağrılar da sayılır): 2 + 58 = 60.
    for (let i = 0; i < 58; i++) await ready(b, code, i % 2 === 0);
    await expectError(ready(b, code), /rate_limited/);
    await admin('delete from realtime.messages');
  });

  it('maçı biten odanın linki bitmiş maça götürmez; başlarken yarım maçlar teslim sayılır', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const old = await pair(a, c);
    const { code } = await create(a);
    await join(b, code);
    await ready(a, code);
    await ready(b, code);
    const started = await call(a, 'public.start_room_game($1)', [code]);
    // Alfa'nın Gama ile yarım maçı Gama'nın zaferiyle biter.
    expect(await match(old)).toMatchObject({ status: 'finished', winner_id: c.id });
    expect((await join(b, code)).gameId).toBe(started.gameId);
    await as(b, 'select public.resign_match($1)', [started.gameId]);
    await expectError(join(b, code), /not_found/);
    await expectError(join(a, code), /not_found/);
    await admin('delete from realtime.messages');
  });

  it('yeni oda kurmak eski bekleyen odayı kapatır; misafir de oda kurabilir', async () => {
    const g = await signUp('Misafir', { guest: true });
    const first = await create(g);
    const second = await create(g);
    expect(second.code).not.toBe(first.code);
    const b = await signUp('Beta');
    await expectError(join(b, first.code), /not_found/);
    await join(b, second.code);
    await admin('delete from realtime.messages');
  });
});

describe('temizlik', () => {
  it('30 günden eski bitmiş maçlar ve hamleleri silinir; yeniler kalır', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const old = await pair(a, b);
    await as(a, 'select public.resign_match($1)', [old]);
    const fresh = await pair(a, b);
    await as(a, 'select public.resign_match($1)', [fresh]);
    await admin(`update public.matches set updated_at = now() - interval '31 days' where id = $1`, [
      old,
    ]);
    // updated_at tetikleyicisi yukarıdaki güncellemeyi ezer; tetikleyiciyi atlayarak yaz.
    await admin('alter table public.matches disable trigger matches_touch_updated_at');
    await admin(`update public.matches set updated_at = now() - interval '31 days' where id = $1`, [
      old,
    ]);
    await admin('alter table public.matches enable trigger matches_touch_updated_at');

    const removed = await admin<{ n: number }>('select public.cleanup_old_matches() as n');
    expect(removed[0]!.n).toBe(1);
    expect((await admin<{ id: string }>('select id from public.matches')).map((r) => r.id)).toEqual(
      [fresh],
    );
    expect(await admin('select * from public.boards where match_id = $1', [old])).toEqual([]);
  });

  it('istemci temizlik fonksiyonunu çağıramaz', async () => {
    const a = await signUp('Alfa');
    await expectError(as(a, 'select public.cleanup_old_matches()'), /permission denied/);
  });
});

describe('güvenlik sıkılaştırması', () => {
  /** updated_at tetikleyicisini atlayarak maçın zamanını geri alır. */
  async function backdateMatch(id: string, interval: string) {
    await admin('alter table public.matches disable trigger matches_touch_updated_at');
    await admin(`update public.matches set updated_at = now() - $2::interval where id = $1`, [
      id,
      interval,
    ]);
    await admin('alter table public.matches enable trigger matches_touch_updated_at');
  }

  async function befriend(a: User, b: User, bName: string) {
    await as(a, 'select public.send_friend_request($1)', [bName]);
    const id = (await admin<{ id: string }>('select id from public.friendships'))[0]!.id;
    await as(b, 'select public.respond_friend_request($1, true)', [id]);
  }

  const dm = (from: User, to: User, content: string) =>
    as(from, 'insert into public.messages (receiver_id, content) values ($1, $2)', [
      to.id,
      content,
    ]);

  it('fonksiyon yetkileri izin listesiyle aynı; sonradan eklenen fonksiyon kapalı başlar', async () => {
    const executable = async (role: string) =>
      (
        await admin<{ name: string }>(
          `select n.nspname || '.' || p.proname as name from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and has_function_privilege($1, p.oid, 'execute')
           order by 1`,
          [role],
        )
      ).map((r) => r.name);
    expect(await executable('anon')).toEqual(['public.is_username_available']);
    expect(await executable('authenticated')).toEqual(
      [
        'private.are_friends',
        'public.block_user',
        'public.can_use_realtime_topic',
        'public.claim_disconnect_win',
        'public.claim_timeout',
        'public.create_room',
        'public.find_match',
        'public.join_room',
        'public.kick_room_player',
        'public.leave_room',
        'public.set_room_ready',
        'public.start_room_game',
        'public.update_room_settings',
        'public.heartbeat',
        'public.is_guest_session',
        'public.is_match_player',
        'public.is_username_available',
        'public.leave_queue',
        'public.make_move',
        'public.place_ships',
        'public.remove_friendship',
        'public.release_guest_name',
        'public.request_rematch',
        'public.resign_match',
        'public.respond_friend_request',
        'public.send_friend_request',
        'public.set_username',
        'public.upgrade_profile',
      ].sort(),
    );

    await admin(
      'create function public.tmp_probe() returns integer language sql as $$ select 1 $$',
    );
    const probe = await admin<{ anon: boolean; auth: boolean }>(
      `select has_function_privilege('anon', 'public.tmp_probe()', 'execute') as anon,
              has_function_privilege('authenticated', 'public.tmp_probe()', 'execute') as auth`,
    );
    await admin('drop function public.tmp_probe()');
    expect(probe[0]).toEqual({ anon: false, auth: false });
  });

  it('arkadaşlık grafiği RPC ile sorgulanamaz; mesaj yetkisi çalışmaya devam eder', async () => {
    const a = await signUp('Astrid');
    const b = await signUp('Bjorn');
    const c = await signUp('Gama');
    await befriend(a, b, 'Bjorn');
    await expectError(
      as(c, 'select public.are_friends($1, $2)', [a.id, b.id]),
      /does not exist|permission denied/,
    );
    await dm(a, b, 'hey');
    await expectError(dm(c, a, 'hey'), /row-level security/);
  });

  it('özel mesaj hız sınırı: dakikada 20', async () => {
    const a = await signUp('Astrid');
    const b = await signUp('Bjorn');
    await befriend(a, b, 'Bjorn');
    for (let i = 0; i < 20; i += 1) await dm(a, b, `m${i}`);
    await expectError(dm(a, b, 'fazla'), 'rate_limited');
    expect(await admin('select id from public.messages')).toHaveLength(20);
    // Karşı taraf etkilenmez.
    await dm(b, a, 'ok');
  });

  it('arkadaşlık işlemleri hız sınırı', async () => {
    const a = await signUp('Astrid');
    await signUp('Bjorn');
    await admin(
      `insert into private.rate_limits (user_id, action, window_start, hits)
       values ($1, 'friendship', date_bin('1 hour', now(), timestamptz '2000-01-01 00:00:00+00'), 60)`,
      [a.id],
    );
    await expectError(as(a, 'select public.send_friend_request($1)', ['Bjorn']), 'rate_limited');
    expect(await admin('select * from public.friendships')).toEqual([]);
    // İstemci sayaç tablosunu göremez.
    await expectError(as(a, 'select * from private.rate_limits'), /permission denied/);
  });

  it('maç açma hız sınırı: saatte 30 maç', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    await admin(
      `insert into public.matches (player1_id, player2_id, current_turn, first_player_id, status, finish_reason)
       select $1, $2, $1, $1, 'finished', 'resign' from generate_series(1, 30)`,
      [a.id, b.id],
    );
    await expectError(as(a, 'select public.find_match()'), 'rate_limited');
    await admin(`update public.matches set created_at = now() - interval '2 hours'`);
    await pair(a, b);
  });

  it('süresi dolmuş turda atış reddedilir (2 sn pay)', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const id = await pair(a, b);
    await place(a, id, FLEET_A);
    await place(b, id, FLEET_A);
    await admin(
      `update public.matches set turn_ends_at = now() - interval '10 minutes' where id = $1`,
      [id],
    );
    await expectError(fire(a, id, 5, 5), 'turn_expired');
    await admin(
      `update public.matches set turn_ends_at = now() - interval '1 second' where id = $1`,
      [id],
    );
    expect((await fire(a, id, 5, 5)).result).toBe('miss');
  });

  it('atış yapılmadan biten maç istatistiğe yazılmaz', async () => {
    const a = await signUp('Alfa');
    const g = await signUp('Misafir', { guest: true });
    const id = await pair(a, g);
    await as(g, 'select public.resign_match($1)', [id]);
    expect(await match(id)).toMatchObject({ winner_id: a.id, finish_reason: 'resign' });
    expect(await profile(a)).toMatchObject({ wins: 0, losses: 0 });
    expect(await profile(g)).toMatchObject({ wins: 0, losses: 0 });
  });

  it('rövanş: süresi geçince ve oyunculardan biri başka maçtayken açılmaz', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const c = await signUp('Gama');
    const m1 = await pair(a, b);
    await as(a, 'select public.resign_match($1)', [m1]);
    const first = await as<{ r: string | null }>(a, 'select public.request_rematch($1) as r', [m1]);
    expect(first[0]!.r).toBeNull();

    // A başka bir maça geçti: B'nin kabulü zorla maç açmaz.
    const m2 = await pair(a, c);
    await expectError(as(b, 'select public.request_rematch($1)', [m1]), 'player_busy');
    await as(a, 'select public.resign_match($1)', [m2]);

    // Pencere doldu: günler sonra kabul edilemez; tekrar istemek pencereyi uzatmaz.
    await backdateMatch(m1, '20 days');
    await expectError(as(a, 'select public.request_rematch($1)', [m1]), 'rematch_expired');
    await expectError(as(b, 'select public.request_rematch($1)', [m1]), 'rematch_expired');
    expect(await admin(`select id from public.matches where status <> 'finished'`)).toEqual([]);
  });

  it('rövanşı tekrar istemek pencereyi uzatmaz', async () => {
    const a = await signUp('Alfa');
    const b = await signUp('Beta');
    const m1 = await pair(a, b);
    await as(a, 'select public.resign_match($1)', [m1]);
    await as(a, 'select public.request_rematch($1)', [m1]);
    await backdateMatch(m1, '4 minutes');
    await as(a, 'select public.request_rematch($1)', [m1]);
    const updated = await admin<{ old: boolean }>(
      `select updated_at < now() - interval '3 minutes' as old from public.matches where id = $1`,
      [m1],
    );
    expect(updated[0]!.old).toBe(true);
    // Pencere içinde kabul edilir.
    const second = await as<{ r: string }>(b, 'select public.request_rematch($1) as r', [m1]);
    expect(second[0]!.r).toBeTruthy();
  });

  it('kullanıcı adında görünmez ve yön değiştiren karakterler reddedilir; NFKC uygulanır', async () => {
    const invalid = ['Alice\u200B', '\u202EecilA', 'Al\u200Dice', 'Ali\u00ADce', 'Ali\u3164ce'];
    for (const name of invalid) {
      const rows = await admin<{ ok: boolean }>('select public.is_valid_username($1) as ok', [
        name,
      ]);
      expect(rows[0]!.ok, JSON.stringify(name)).toBe(false);
    }
    // Gerçek harfler (Türkçe, Arapça, aksanlı) etkilenmez.
    for (const name of ['Çağrı Şen', 'قبطان', 'Éloïse_99', 'Björn-Ulf']) {
      const rows = await admin<{ ok: boolean }>('select public.is_valid_username($1) as ok', [
        name,
      ]);
      expect(rows[0]!.ok, name).toBe(true);
    }
    const n = await admin<{ n: string }>('select public.normalize_username($1) as n', [
      '\uFF21lice',
    ]);
    expect(n[0]!.n).toBe('Alice');
    const u = await signUp('Alice\u200B');
    expect((await profile(u)).username).toBe('Kaptan');
  });

  it('misafir bir hesabın adını birebir alamaz', async () => {
    await signUp('Alice');
    await expectError(signUp('alice', { guest: true }), 'name_taken');
    const g = await signUp('Misafir Kaptan', { guest: true });
    await expectError(as(g, 'select public.set_username($1)', ['ALICE']), 'name_taken');
    await as(g, 'select public.set_username($1)', ['Deniz Kurdu']);
    expect((await profile(g)).username).toBe('Deniz Kurdu');
  });

  it('engellenen taraf istek yanıtından engeli anlayamaz', async () => {
    const a = await signUp('Astrid');
    const b = await signUp('Bjorn');
    await as(a, 'select public.block_user($1)', [b.id]);
    const r = await as<{ r: { status: string; requester_id: string } | null }>(
      b,
      'select to_jsonb(public.send_friend_request($1)) as r',
      ['Astrid'],
    );
    expect(r[0]!.r).toMatchObject({ status: 'pending', requester_id: b.id });
    expect(await admin('select status from public.friendships')).toEqual([{ status: 'blocked' }]);
  });

  it('temizlik: eski mesajlar ve oynamayan misafirler silinir', async () => {
    const a = await signUp('Astrid');
    const b = await signUp('Bjorn');
    await befriend(a, b, 'Bjorn');
    await dm(a, b, 'eski');
    await dm(a, b, 'yeni');
    await admin(
      `update public.messages set created_at = now() - interval '91 days' where content = 'eski'`,
    );
    const stale = await signUp('Eski Misafir', { guest: true });
    const fresh = await signUp('Yeni Misafir', { guest: true });
    const playing = await signUp('Oyuncu Misafir', { guest: true });
    await admin(
      `update auth.users set created_at = now() - interval '40 days' where id = any($1::uuid[])`,
      [[stale.id, playing.id, a.id]],
    );
    await pair(playing, b);

    await admin('select public.cleanup_old_matches()');
    const contents = await admin<{ content: string }>('select content from public.messages');
    expect(contents.map((r) => r.content)).toEqual(['yeni']);
    const left = (await admin<{ id: string }>('select id from auth.users')).map((r) => r.id);
    expect(left).not.toContain(stale.id);
    expect(left).toEqual(expect.arrayContaining([a.id, b.id, fresh.id, playing.id]));
  });
});

describe('sosyal giriş profilleri (Google, X, GitHub)', () => {
  const NEW_AVATAR =
    /^(captain|admiral|pirate|sailor|lookout|cook|mermaid|kraken|parrot|skeleton|navigator|gunner):(red|gold|blue|green|iron|cream)$/;

  /** Sağlayıcıdan gelen kullanıcı: istemci 'username'/'avatar' göndermez, sağlayıcı alanları gelir. */
  async function oauthUser(meta: Record<string, unknown>) {
    counter += 1;
    const rows = await admin<{ id: string }>(
      `insert into auth.users (email, is_anonymous, raw_user_meta_data)
       values ($1, false, $2::jsonb) returning id`,
      [`oauth${counter}@test.dev`, JSON.stringify(meta)],
    );
    return { id: rows[0]!.id, guest: false } satisfies User;
  }

  it('GitHub: takma ad (user_name) kullanılır; hesap misafir değildir; avatar yeni setten', async () => {
    const u = await oauthUser({
      user_name: 'octo-cat',
      preferred_username: 'octo-cat',
      name: 'Octo Cat',
      avatar_url: 'https://avatars.example/u/1',
      provider_id: '1',
    });
    const p = await profile(u);
    expect(p).toMatchObject({ username: 'octo-cat', is_guest: false });
    expect(p.avatar_url).toMatch(NEW_AVATAR);
  });

  it('Google: görünen ad (name / full_name) kullanılır; fotoğraf adresi avatar olmaz', async () => {
    const u = await oauthUser({
      name: 'Ayşe Yılmaz',
      full_name: 'Ayşe Yılmaz',
      picture: 'https://lh3.example/photo.jpg',
      avatar_url: 'https://lh3.example/photo.jpg',
      email: 'ayse@example.com',
    });
    const p = await profile(u);
    expect(p.username).toBe('Ayşe Yılmaz');
    expect(p.avatar_url).toMatch(NEW_AVATAR);
  });

  it('X: önce kullanıcı adı; yalnızca görünen ad varsa emoji ve noktalama atılır', async () => {
    const handle = await oauthUser({ user_name: 'deniz_kurdu', name: 'Deniz 🌊 Kurdu' });
    expect((await profile(handle)).username).toBe('deniz_kurdu');
    const named = await oauthUser({ name: 'Deniz 🌊 Kurdu' });
    expect((await profile(named)).username).toBe('Deniz Kurdu');
  });

  it('uzun ve noktalamalı ad 16 karaktere kısalır ve geçerli olur', async () => {
    const u = await oauthUser({ full_name: "Dr. John O'Neil-Smith Jr." });
    const name = (await profile(u)).username;
    expect(name).toBe('Dr John ONeil-Sm');
    const ok = await admin<{ ok: boolean }>('select public.is_valid_username($1) as ok', [name]);
    expect(ok[0]!.ok).toBe(true);
  });

  it('görünmez karakterler atılır; kullanılabilir ad yoksa "Kaptan"', async () => {
    const zw = await oauthUser({ user_name: 'Al\u200Bice\u202E' });
    expect((await profile(zw)).username).toBe('Alice');
    const none = await oauthUser({ name: '🙂🙂', user_name: '..' });
    expect((await profile(none)).username).toBe('Kaptan');
    // İkinci "Kaptan" hesap adı olarak çakışır: sonuna rakam eklenir.
    const empty = await oauthUser({});
    expect((await profile(empty)).username).toMatch(/^Kaptan\d{5}$/);
  });

  it('hesap adı alınmışsa sonuna rakam eklenir (büyük/küçük harf duyarsız)', async () => {
    await signUp('octo-cat');
    const u = await oauthUser({ user_name: 'Octo-Cat' });
    expect((await profile(u)).username).toMatch(/^Octo-Cat\d{5}$/);
  });

  it('hızlı oyun ve kayıt: gönderilen ad ve avatar korunur; bozuk avatar yeni setten seçilir', async () => {
    const g = await signUp('Demir Björn', { guest: true, avatar: 'kraken:green' });
    expect(await profile(g)).toMatchObject({
      username: 'Demir Björn',
      avatar_url: 'kraken:green',
      is_guest: true,
    });
    const bad = await signUp('Kızıl Leif', { avatar: 'https://evil.example/x.png' });
    expect((await profile(bad)).avatar_url).toMatch(NEW_AVATAR);
  });

  it('yardımcı fonksiyonlar istemciye kapalı', async () => {
    const rows = await admin<{ anon: boolean; auth: boolean }>(
      `select has_function_privilege('anon', 'private.clean_username(text)', 'execute') as anon,
              has_function_privilege('authenticated', 'private.random_avatar()', 'execute') as auth`,
    );
    expect(rows[0]).toEqual({ anon: false, auth: false });
  });
});

describe('benzersiz adlar (hesap ve misafir)', () => {
  /** Girişsiz (anon) ad denetimi: hızlı oyun alanı yazarken bunu sorar. */
  async function anonAvailable(name: string) {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
    await db.exec('set role anon');
    try {
      return (
        await db.query<{ ok: boolean }>('select public.is_username_available($1) as ok', [name])
      ).rows[0]!.ok;
    } finally {
      await db.exec('reset role');
    }
  }

  /** Misafiri 2 gün öncesine çeker: giriş ve kayıt zamanı eski (maçı yoksa bayat). */
  async function makeIdle(user: User) {
    await admin(
      `update auth.users set created_at = now() - interval '2 days',
         last_sign_in_at = now() - interval '2 days' where id = $1`,
      [user.id],
    );
  }

  it('misafir-misafir: aynı ad (büyük/küçük harf duyarsız) ikinci kez alınamaz', async () => {
    await signUp('Demir Leif', { guest: true });
    expect(await anonAvailable('demir leif')).toBe(false);
    expect(await anonAvailable('  DEMIR   Leif ')).toBe(false);
    await expectError(signUp('DEMIR LEIF', { guest: true }), 'name_taken');
    expect(await anonAvailable('Demir Leif2')).toBe(true);
  });

  it('misafir-hesap: iki yönde de çakışma reddedilir', async () => {
    await signUp('Gök Astrid', { guest: true });
    await expectError(signUp('gök astrid'), 'name_taken');
    await signUp('Tunç Ivar');
    await expectError(signUp('TUNÇ IVAR', { guest: true }), 'name_taken');
  });

  it('bayat misafirin adı devralınır; eski misafir ad+rakam olur', async () => {
    const old = await signUp('Kuzgun Ulf', { guest: true });
    await makeIdle(old);
    expect(await anonAvailable('kuzgun ulf')).toBe(true);
    const fresh = await signUp('kuzgun ulf', { guest: true });
    expect((await profile(fresh)).username).toBe('kuzgun ulf');
    expect((await profile(old)).username).toMatch(/^Kuzgun Ulf\d{5}$/);
  });

  it('bayat misafirin adı set_username ile de devralınır', async () => {
    const old = await signUp('Buz Sigrid', { guest: true });
    await makeIdle(old);
    const me = await signUp('Demir Harald');
    await as(me, 'select public.set_username($1)', ['BUZ SIGRID']);
    expect((await profile(me)).username).toBe('BUZ SIGRID');
    expect((await profile(old)).username).toMatch(/^Buz Sigrid\d{5}$/);
  });

  it('etkin misafirin ve hesabın adı devralınmaz', async () => {
    // Eski kayıt ama yeni giriş: etkin.
    const signedIn = await signUp('Ejder Ylva', { guest: true });
    await admin(
      `update auth.users set created_at = now() - interval '3 days', last_sign_in_at = now()
       where id = $1`,
      [signedIn.id],
    );
    await expectError(signUp('Ejder Ylva', { guest: true }), 'name_taken');

    // Eski giriş ama son 24 saatte maçı var: etkin.
    const playing = await signUp('Kızıl Ingrid', { guest: true });
    const rival = await signUp('Rakip Kaptan');
    await pair(playing, rival);
    await makeIdle(playing);
    expect(await anonAvailable('Kızıl Ingrid')).toBe(false);
    await expectError(signUp('kızıl ingrid', { guest: true }), 'name_taken');

    // Hesap ne kadar eski olursa olsun.
    const account = await signUp('Eski Hesap');
    await makeIdle(account);
    expect(await anonAvailable('Eski Hesap')).toBe(false);
    await expectError(signUp('eski hesap', { guest: true }), 'name_taken');
    expect((await profile(account)).username).toBe('Eski Hesap');
  });

  it('kendi adı engel değildir (büyük/küçük harf değişikliği dahil)', async () => {
    const g = await signUp('Deniz Kurdu', { guest: true });
    const ok = await as<{ ok: boolean }>(g, 'select public.is_username_available($1) as ok', [
      'DENİZ KURDU'.toLocaleLowerCase('tr'),
    ]);
    expect(ok[0]!.ok).toBe(true);
    await as(g, 'select public.set_username($1)', ['DENIZ KURDU']);
    expect((await profile(g)).username).toBe('DENIZ KURDU');
  });

  it('çıkış yapan misafir adını bırakır; hesapta bir şey olmaz', async () => {
    const g = await signUp('Gök Bjorn', { guest: true });
    await as(g, 'select public.release_guest_name()');
    expect((await profile(g)).username).toMatch(/^Gök Bjorn\d{5}$/);
    const again = await signUp('Gök Bjorn', { guest: true });
    expect((await profile(again)).username).toBe('Gök Bjorn');

    const u = await signUp('Hesaplı Kaptan');
    await as(u, 'select public.release_guest_name()');
    expect((await profile(u)).username).toBe('Hesaplı Kaptan');
  });

  it('migration eski çift adları düzeltir: hesap ya da en eski profil adı korur', async () => {
    const account = await signUp('Çift Ad');
    const g1 = await signUp('Misafir Bir', { guest: true });
    const g2 = await signUp('Misafir Iki', { guest: true });
    const g3 = await signUp('Misafir Uc', { guest: true });
    const g4 = await signUp('Misafir Dort', { guest: true });
    // Eski veritabanı: yalnızca hesap adları benzersizdi, misafirler aynı adı paylaşabiliyordu.
    await admin('drop index public.profiles_username_unique');
    await admin(`update public.profiles set username = 'çift ad' where id = any($1::uuid[])`, [
      [g1.id, g2.id],
    ]);
    await admin(`update public.profiles set username = 'İkiz' where id = any($1::uuid[])`, [
      [g3.id, g4.id],
    ]);
    await admin(`update public.profiles set created_at = now() - interval '5 days' where id = $1`, [
      g4.id,
    ]);

    await db.exec(read('../migrations/20261206000003_unique_names.sql'));

    expect((await profile(account)).username).toBe('Çift Ad');
    expect((await profile(g1)).username).toMatch(/^çift ad\d{5}$/);
    expect((await profile(g2)).username).toMatch(/^çift ad\d{5}$/);
    expect((await profile(g4)).username).toBe('İkiz');
    expect((await profile(g3)).username).toMatch(/^İkiz\d{5}$/);
    const idx = await admin<{ def: string }>(
      `select indexdef as def from pg_indexes where indexname = 'profiles_username_unique'`,
    );
    expect(idx[0]!.def).toMatch(/lower\(username\)/);
    expect(idx[0]!.def).not.toMatch(/WHERE/i);
  });

  it('yeni yardımcılar istemciye kapalı; release_guest_name yalnızca girişli', async () => {
    const rows = await admin<{ name: string; anon: boolean; auth: boolean }>(
      `select p.proname as name,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'private'
         and p.proname in ('is_stale_guest', 'username_free', 'free_username', 'claim_username')
       order by 1`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r, r.name).toMatchObject({ anon: false, auth: false });
    const rel = await admin<{ anon: boolean }>(
      `select has_function_privilege('anon', 'public.release_guest_name()', 'execute') as anon`,
    );
    expect(rel[0]!.anon).toBe(false);
  });
});
