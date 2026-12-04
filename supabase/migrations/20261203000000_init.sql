-- =====================================================================================
-- Amiral Battı — Supabase şeması (tablolar, RLS, oyun fonksiyonları)
--
-- Supabase panelinde SQL Editor'e olduğu gibi yapıştırıp çalıştırılabilir (tek seferlik).
-- Kurallar istemcideki oyun motoruyla (src/game) birebir aynıdır:
--   * 10×10 tahta; filo: galleon 5, frigate 4, corvette 3, brig 3, sloop 2.
--   * Gemiler üst üste binemez ve birbirine değemez (çapraz dahil).
--   * extra_shot_on_hit açıksa isabette aynı oyuncu tekrar ateş eder.
--   * Tur süresi dolunca: timeout_policy 'randomShot' → rastgele atış, 'skipTurn' → sıra geçer.
-- Koordinatlar: x = sütun (0–9, "A"–"J"), y = satır (0–9, "1"–"10"). Hücre dizini = y * 10 + x.
--
-- Hata kodları istemciye mesaj olarak döner (ör. 'not_your_turn') ve UI çevirisiyle eşlenir.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. TABLOLAR
-- -------------------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null,
  -- Avatar kimliği "run:renk" biçiminde (ör. "algiz:red"); resim adresi değil.
  avatar_url  text not null default 'algiz:red',
  -- Supabase anonim girişiyle gelen misafir. Misafir adları benzersiz olmak zorunda değil.
  is_guest    boolean not null default false,
  wins        integer not null default 0 check (wins >= 0),
  losses      integer not null default 0 check (losses >= 0),
  shots       integer not null default 0 check (shots >= 0),
  hits        integer not null default 0 check (hits >= 0),
  created_at  timestamptz not null default now(),
  -- İstemcideki checkNickname'in sunucu tarafı: 3–16 karakter, kırpılmış, çift boşluk yok,
  -- ASCII noktalama/kontrol karakteri yok (_ ve - hariç). Harf denetimi yerel ayara (locale)
  -- bağlı olmasın diye ASCII dışı karakterler serbest; asıl harf/rakam kontrolü istemcide.
  constraint profiles_username_format check (
    char_length(username) between 3 and 16
    and username = btrim(username)
    and username !~ '  '
    and username !~ '[\x01-\x1F\x21-\x2C\x2E\x2F\x3A-\x40\x5B-\x5E\x60\x7B-\x7F]'
  ),
  constraint profiles_avatar_format check (avatar_url ~ '^[a-z]+:[a-z]+$')
);
-- Hesap adları benzersiz (büyük/küçük harf duyarsız); misafirler hariç.
create unique index profiles_username_unique on public.profiles (lower(username)) where not is_guest;

create table public.friendships (
  id            uuid primary key default gen_random_uuid(),
  -- 'blocked' durumunda requester_id = engelleyen, addressee_id = engellenen.
  requester_id  uuid not null references public.profiles (id) on delete cascade,
  addressee_id  uuid not null references public.profiles (id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'blocked')),
  created_at    timestamptz not null default now(),
  constraint friendships_not_self check (requester_id <> addressee_id)
);
-- İki kişi arasında tek kayıt (yönden bağımsız).
create unique index friendships_pair_unique on public.friendships (
  least(requester_id, addressee_id), greatest(requester_id, addressee_id)
);
create index friendships_addressee_idx on public.friendships (addressee_id, status);
create index friendships_requester_idx on public.friendships (requester_id, status);

create table public.messages (
  id           bigint generated always as identity primary key,
  sender_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  receiver_id  uuid not null references public.profiles (id) on delete cascade,
  content      text not null check (char_length(btrim(content)) between 1 and 500),
  is_read      boolean not null default false,
  created_at   timestamptz not null default now(),
  constraint messages_not_self check (sender_id <> receiver_id)
);
create index messages_conversation_idx on public.messages (
  least(sender_id, receiver_id), greatest(sender_id, receiver_id), created_at desc
);
create index messages_unread_idx on public.messages (receiver_id) where not is_read;

create table public.matchmaking_queue (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now()
);

create table public.matches (
  id                uuid primary key default gen_random_uuid(),
  player1_id        uuid not null references public.profiles (id) on delete cascade,
  player2_id        uuid not null references public.profiles (id) on delete cascade,
  -- Yerleştirmede: ilk ateş edecek oyuncu. Savaşta: sırası gelen oyuncu.
  current_turn      uuid not null references public.profiles (id) on delete cascade,
  status            text not null default 'placing' check (status in ('placing', 'playing', 'finished')),
  winner_id         uuid references public.profiles (id) on delete set null,
  finish_reason     text check (finish_reason in ('allSunk', 'resign', 'disconnect')),
  -- Oyun ayarları (motordaki GameSettings).
  turn_seconds      integer not null default 20 check (turn_seconds between 0 and 600),
  extra_shot_on_hit boolean not null default false,
  timeout_policy    text not null default 'randomShot' check (timeout_policy in ('randomShot', 'skipTurn')),
  -- Tur saati: sunucu tutar, istemci yalnızca gösterir.
  turn_number       integer not null default 1,
  turn_ends_at      timestamptz,
  -- Rakibin hazır olduğunu göstermek için (boards satırı rakibe kapalı).
  player1_ready     boolean not null default false,
  player2_ready     boolean not null default false,
  first_player_id   uuid not null references public.profiles (id) on delete cascade,
  rematch_requested_by uuid references public.profiles (id) on delete set null,
  rematch_match_id  uuid references public.matches (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint matches_distinct_players check (player1_id <> player2_id),
  constraint matches_turn_is_player check (current_turn in (player1_id, player2_id)),
  constraint matches_finish_consistent check ((status = 'finished') = (finish_reason is not null))
);
create index matches_player1_idx on public.matches (player1_id, status);
create index matches_player2_idx on public.matches (player2_id, status);
create index matches_cleanup_idx on public.matches (status, updated_at);

create table public.boards (
  match_id      uuid not null references public.matches (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  -- [{ship, orientation, origin:{row,col}, cells:[dizin...], hits:[dizin...]}, ...]
  ships_json    jsonb not null default '[]'::jsonb,
  is_ready      boolean not null default false,
  -- Bağlantı kopması kontrolü için nabız. Bu tablo Realtime'a açık değil: nabız mesaj kotası yemez.
  last_seen_at  timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index boards_user_idx on public.boards (user_id);

create table public.moves (
  id           bigint generated always as identity primary key,
  match_id     uuid not null references public.matches (id) on delete cascade,
  shooter_id   uuid not null references public.profiles (id) on delete cascade,
  x            smallint not null check (x between 0 and 9),
  y            smallint not null check (y between 0 and 9),
  result       text not null check (result in ('hit', 'miss', 'sunk')),
  -- Yalnızca result = 'sunk' iken: batan gemi {ship, orientation, origin:{row,col}}.
  sunk_ship    jsonb,
  -- Süre dolduğu için sunucunun attığı rastgele atış.
  auto         boolean not null default false,
  turn_number  integer not null,
  created_at   timestamptz not null default now(),
  constraint moves_unique_cell unique (match_id, shooter_id, x, y),
  constraint moves_sunk_consistent check ((result = 'sunk') = (sunk_ship is not null))
);
create index moves_match_idx on public.moves (match_id, id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger matches_touch_updated_at
  before update on public.matches
  for each row execute function public.touch_updated_at();

-- -------------------------------------------------------------------------------------
-- 2. YARDIMCI FONKSİYONLAR
-- -------------------------------------------------------------------------------------

-- Kullanıcının oturumu misafir (anonim) mi? Supabase bunu JWT'de is_anonymous olarak taşır.
create or replace function public.is_guest_session()
returns boolean language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

create or replace function public.require_user()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  return uid;
end;
$$;

-- RLS içinde kullanılır: çağıran bu maçın oyuncusu mu?
create or replace function public.is_match_player(p_match_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.matches m
    where m.id = p_match_id and auth.uid() in (m.player1_id, m.player2_id)
  )
$$;

create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and least(f.requester_id, f.addressee_id) = least(p_a, p_b)
      and greatest(f.requester_id, f.addressee_id) = greatest(p_a, p_b)
  )
$$;

create or replace function public.ship_size(p_ship text)
returns integer language sql immutable set search_path = '' as $$
  select case p_ship
    when 'galleon' then 5
    when 'frigate' then 4
    when 'corvette' then 3
    when 'brig' then 3
    when 'sloop' then 2
  end
$$;

-- Takma adı istemcideki normalizeNickname gibi düzeltir: kırpar, iç boşlukları teke indirir.
create or replace function public.normalize_username(p_name text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')
$$;

-- profiles_username_format kısıtıyla aynı kural.
create or replace function public.is_valid_username(p_name text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    char_length(p_name) between 3 and 16
    and p_name = btrim(p_name)
    and p_name !~ '  '
    and p_name !~ '[\x01-\x1F\x21-\x2C\x2E\x2F\x3A-\x40\x5B-\x5E\x60\x7B-\x7F]',
    false
  )
$$;

-- Kayıt formu: ad alınmış mı? (Misafir adları sayılmaz.)
create or replace function public.is_username_available(p_username text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_valid_username(public.normalize_username(p_username))
    and not exists (
      select 1 from public.profiles p
      where not p.is_guest
        and lower(p.username) = lower(public.normalize_username(p_username))
        and p.id is distinct from auth.uid()
    )
$$;

-- -------------------------------------------------------------------------------------
-- 3. PROFİL: YENİ KULLANICI TETİKLEYİCİSİ VE MİSAFİRİ HESABA YÜKSELTME
-- -------------------------------------------------------------------------------------

-- auth.users'a eklenen her kullanıcı (kayıt ya da anonim misafir) için profil açar.
-- Ad ve avatar, istemcinin signUp / signInAnonymously ile gönderdiği metadata'dan gelir.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  guest boolean := coalesce(new.is_anonymous, false);
  base text := public.normalize_username(new.raw_user_meta_data ->> 'username');
  avatar text := coalesce(new.raw_user_meta_data ->> 'avatar', '');
  candidate text;
  attempt integer := 0;
begin
  if not public.is_valid_username(base) then
    base := 'Kaptan';
  end if;
  if avatar !~ '^[a-z]+:[a-z]+$' then
    avatar := 'algiz:red';
  end if;
  candidate := base;
  -- Hesaplarda ad benzersiz olmalı. Formdaki ön kontrolden sonra yarış olursa sonuna rakam ekle.
  while not guest and exists (
    select 1 from public.profiles p where not p.is_guest and lower(p.username) = lower(candidate)
  ) loop
    attempt := attempt + 1;
    candidate := left(base, 11) || floor(random() * 90000 + 10000)::int::text;
    if attempt > 20 then
      raise exception 'name_taken' using errcode = 'P0001';
    end if;
  end loop;
  insert into public.profiles (id, username, avatar_url, is_guest)
  values (new.id, candidate, avatar, guest);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Misafir, e-posta ve şifre bağladıktan (supabase.auth.updateUser) sonra bunu çağırır:
-- profil hesaba dönüşür, kimlik (id) ve istatistikler korunur.
create or replace function public.upgrade_profile(p_username text)
returns public.profiles language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  name text := public.normalize_username(p_username);
  still_anonymous boolean;
  result public.profiles;
begin
  select coalesce(u.is_anonymous, false) into still_anonymous from auth.users u where u.id = uid;
  if still_anonymous then
    raise exception 'not_upgraded' using errcode = 'P0001';
  end if;
  if not public.is_valid_username(name) then
    raise exception 'invalid_nickname' using errcode = 'P0001';
  end if;
  if not public.is_username_available(name) then
    raise exception 'name_taken' using errcode = 'P0001';
  end if;
  update public.profiles set username = name, is_guest = false where id = uid
  returning * into result;
  return result;
end;
$$;

-- Kayıtlı kullanıcının adını değiştirmesi (profil ekranı).
create or replace function public.set_username(p_username text)
returns public.profiles language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  name text := public.normalize_username(p_username);
  result public.profiles;
begin
  if not public.is_valid_username(name) then
    raise exception 'invalid_nickname' using errcode = 'P0001';
  end if;
  if not public.is_guest_session() and not public.is_username_available(name) then
    raise exception 'name_taken' using errcode = 'P0001';
  end if;
  update public.profiles set username = name where id = uid returning * into result;
  return result;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 4. ARKADAŞLIK
-- Misafirler arkadaşlık ve özel mesaj kullanamaz (kimlikleri kalıcı değil).
-- -------------------------------------------------------------------------------------

create or replace function public.require_account()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  uid uuid := public.require_user();
begin
  if public.is_guest_session() then
    raise exception 'account_required' using errcode = 'P0001';
  end if;
  return uid;
end;
$$;

create or replace function public.send_friend_request(p_username text)
returns public.friendships language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_account();
  target uuid;
  existing public.friendships;
  result public.friendships;
begin
  select p.id into target from public.profiles p
  where not p.is_guest and lower(p.username) = lower(public.normalize_username(p_username));
  if target is null then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;
  if target = uid then
    raise exception 'cannot_add_self' using errcode = 'P0001';
  end if;

  select * into existing from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(uid, target)
    and greatest(f.requester_id, f.addressee_id) = greatest(uid, target)
  for update;

  if existing.id is null then
    insert into public.friendships (requester_id, addressee_id) values (uid, target)
    returning * into result;
    return result;
  end if;
  if existing.status = 'blocked' then
    -- Engellenen taraf bunu bilmez: istek "gönderildi" gibi davranılır ama kayıt değişmez.
    if existing.requester_id = uid then
      raise exception 'user_blocked' using errcode = 'P0001';
    end if;
    return null;
  end if;
  if existing.status = 'pending' and existing.addressee_id = uid then
    -- Karşı taraf zaten istek göndermiş: kabul et.
    update public.friendships set status = 'accepted' where id = existing.id returning * into result;
    return result;
  end if;
  return existing;
end;
$$;

create or replace function public.respond_friend_request(p_request_id uuid, p_accept boolean)
returns public.friendships language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_account();
  result public.friendships;
begin
  if p_accept then
    update public.friendships set status = 'accepted'
    where id = p_request_id and addressee_id = uid and status = 'pending'
    returning * into result;
  else
    delete from public.friendships
    where id = p_request_id and addressee_id = uid and status = 'pending'
    returning * into result;
  end if;
  if result.id is null then
    raise exception 'request_not_found' using errcode = 'P0001';
  end if;
  return result;
end;
$$;

-- Arkadaşlıktan çıkar, gönderilen isteği geri al ya da kendi koyduğun engeli kaldır.
create or replace function public.remove_friendship(p_other_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_account();
begin
  delete from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(uid, p_other_id)
    and greatest(f.requester_id, f.addressee_id) = greatest(uid, p_other_id)
    and (f.status <> 'blocked' or f.requester_id = uid);
end;
$$;

create or replace function public.block_user(p_other_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_account();
begin
  if p_other_id = uid then
    raise exception 'cannot_block_self' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles where id = p_other_id) then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;
  -- Var olan kayıt (arkadaşlık/istek/karşı tarafın engeli) bu engelle değişir.
  delete from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(uid, p_other_id)
    and greatest(f.requester_id, f.addressee_id) = greatest(uid, p_other_id);
  insert into public.friendships (requester_id, addressee_id, status)
  values (uid, p_other_id, 'blocked');
end;
$$;

-- -------------------------------------------------------------------------------------
-- 5. MAÇ BULMA
-- -------------------------------------------------------------------------------------

-- Sırada bu kadar süredir nabız vermeyen oyuncu eşleştirilmez (sekmeyi kapatmış olabilir).
-- İstemci beklerken find_match'i 20 sn'de bir yeniden çağırarak yerini tazeler.
create or replace function public.queue_ttl()
returns interval language sql immutable set search_path = '' as $$
  select interval '60 seconds'
$$;

create or replace function public.create_match(p_first uuid, p_second uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  insert into public.matches (player1_id, player2_id, current_turn, first_player_id)
  values (p_first, p_second, p_first, p_first)
  returning id into new_id;
  insert into public.boards (match_id, user_id) values (new_id, p_first), (new_id, p_second);
  return new_id;
end;
$$;

-- Sonuç: {"status":"matched","match_id":...} ya da {"status":"queued"}.
-- Sıradaki oyuncu, Realtime ile matches tablosuna player1_id = kendisi olan kaydın eklenmesini dinler.
create or replace function public.find_match()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  active uuid;
  other uuid;
  new_id uuid;
begin
  -- Yarım kalmış maç varsa oraya dön (sayfa yenilendi ya da bildirim kaçtı).
  select m.id into active from public.matches m
  where m.status in ('placing', 'playing') and uid in (m.player1_id, m.player2_id)
  order by m.created_at desc limit 1;
  if active is not null then
    delete from public.matchmaking_queue where user_id = uid;
    return jsonb_build_object('status', 'matched', 'match_id', active);
  end if;

  -- Eşleşmeyi sıraya sok: iki oyuncu aynı anda boş sıra görüp ikisi de beklemeye geçmesin.
  perform pg_advisory_xact_lock(hashtext('amiral_batti_matchmaking'));

  select q.user_id into other from public.matchmaking_queue q
  where q.user_id <> uid and q.joined_at > now() - public.queue_ttl()
  order by q.joined_at
  limit 1
  for update skip locked;

  if other is null then
    insert into public.matchmaking_queue (user_id) values (uid)
    on conflict (user_id) do update set joined_at = now();
    return jsonb_build_object('status', 'queued');
  end if;

  delete from public.matchmaking_queue where user_id in (uid, other);
  -- Önce bekleyen başlar.
  new_id := public.create_match(other, uid);
  return jsonb_build_object('status', 'matched', 'match_id', new_id);
end;
$$;

create or replace function public.leave_queue()
returns void language sql security definer set search_path = '' as $$
  delete from public.matchmaking_queue where user_id = auth.uid()
$$;

-- -------------------------------------------------------------------------------------
-- 6. OYUN: YERLEŞTİRME, ATIŞ, SÜRE, TESLİM, BAĞLANTI, RÖVANŞ
-- -------------------------------------------------------------------------------------

-- Maçı kilitleyerek okur; çağıran oyuncu değilse hata.
create or replace function public.lock_match_for(p_match_id uuid, p_uid uuid)
returns public.matches language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
begin
  select * into m from public.matches where id = p_match_id for update;
  if m.id is null or p_uid not in (m.player1_id, m.player2_id) then
    raise exception 'not_in_match' using errcode = 'P0001';
  end if;
  return m;
end;
$$;

create or replace function public.opponent_of(m public.matches, p_uid uuid)
returns uuid language sql immutable set search_path = '' as $$
  select case when m.player1_id = p_uid then m.player2_id else m.player1_id end
$$;

create or replace function public.turn_deadline(m public.matches)
returns timestamptz language sql stable set search_path = '' as $$
  select case when m.turn_seconds > 0 then now() + make_interval(secs => m.turn_seconds) end
$$;

-- Maçı bitirir ve istatistikleri yazar (kazanan/kaybeden, atış/isabet).
create or replace function public.finish_match(p_match_id uuid, p_winner uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
  loser uuid;
begin
  update public.matches
  set status = 'finished', winner_id = p_winner, finish_reason = p_reason, turn_ends_at = null
  where id = p_match_id and status <> 'finished'
  returning * into m;
  if m.id is null then
    return;
  end if;
  loser := public.opponent_of(m, p_winner);
  update public.profiles p set
    wins = p.wins + case when p.id = p_winner then 1 else 0 end,
    losses = p.losses + case when p.id = loser then 1 else 0 end,
    shots = p.shots + (select count(*) from public.moves mv where mv.match_id = m.id and mv.shooter_id = p.id),
    hits = p.hits + (
      select count(*) from public.moves mv
      where mv.match_id = m.id and mv.shooter_id = p.id and mv.result <> 'miss'
    )
  where p.id in (p_winner, loser);
end;
$$;

-- Gemi yerleşimi. İstemci boards tablosuna doğrudan yazamaz: filo burada kurallara göre
-- doğrulanır (eksik/fazla gemi, tahta dışı, çakışma, temas = hile).
-- p_ships: [{"ship":"galleon","orientation":"horizontal","origin":{"row":0,"col":0}}, ...]
create or replace function public.place_ships(p_match_id uuid, p_ships jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
  ship jsonb;
  ship_name text;
  orientation text;
  size integer;
  r integer;
  c integer;
  i integer;
  seen text[] := '{}';
  ship_cells integer[];
  all_cells integer[] := '{}';
  normalized jsonb := '[]'::jsonb;
  a integer;
  b integer;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status <> 'placing' then
    raise exception 'wrong_phase' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.boards where match_id = m.id and user_id = uid and is_ready) then
    raise exception 'already_ready' using errcode = 'P0001';
  end if;

  if jsonb_typeof(p_ships) is distinct from 'array' or jsonb_array_length(p_ships) <> 5 then
    raise exception 'invalid_fleet' using errcode = 'P0001';
  end if;

  for ship in select value from jsonb_array_elements(p_ships) loop
    if jsonb_typeof(ship) <> 'object'
      or jsonb_typeof(ship -> 'ship') is distinct from 'string'
      or jsonb_typeof(ship -> 'orientation') is distinct from 'string'
      or jsonb_typeof(ship -> 'origin' -> 'row') is distinct from 'number'
      or jsonb_typeof(ship -> 'origin' -> 'col') is distinct from 'number' then
      raise exception 'invalid_fleet' using errcode = 'P0001';
    end if;
    ship_name := ship ->> 'ship';
    orientation := ship ->> 'orientation';
    size := public.ship_size(ship_name);
    if size is null or ship_name = any (seen) or orientation not in ('horizontal', 'vertical') then
      raise exception 'invalid_fleet' using errcode = 'P0001';
    end if;
    -- Küçük bir tam sayı olmalı (1.5 ya da 1e12 gibi değerler reddedilir).
    if abs((ship -> 'origin' ->> 'row')::numeric) > 100 or abs((ship -> 'origin' ->> 'col')::numeric) > 100
      or (ship -> 'origin' ->> 'row')::numeric % 1 <> 0 or (ship -> 'origin' ->> 'col')::numeric % 1 <> 0 then
      raise exception 'invalid_fleet' using errcode = 'P0001';
    end if;
    seen := seen || ship_name;
    r := (ship -> 'origin' ->> 'row')::numeric::integer;
    c := (ship -> 'origin' ->> 'col')::numeric::integer;

    ship_cells := '{}';
    for i in 0 .. size - 1 loop
      a := case when orientation = 'vertical' then r + i else r end;
      b := case when orientation = 'horizontal' then c + i else c end;
      if a < 0 or a > 9 or b < 0 or b > 9 then
        raise exception 'invalid_fleet' using errcode = 'P0001';
      end if;
      ship_cells := ship_cells || (a * 10 + b);
    end loop;

    -- Çakışma ve temas (çapraz dahil): daha önce eklenen gemilerin hücrelerine Chebyshev uzaklığı ≥ 2.
    for i in 1 .. coalesce(array_length(all_cells, 1), 0) loop
      for a in select unnest(ship_cells) loop
        if abs(all_cells[i] / 10 - a / 10) <= 1 and abs(all_cells[i] % 10 - a % 10) <= 1 then
          raise exception 'invalid_fleet' using errcode = 'P0001';
        end if;
      end loop;
    end loop;

    all_cells := all_cells || ship_cells;
    normalized := normalized || jsonb_build_array(jsonb_build_object(
      'ship', ship_name,
      'orientation', orientation,
      'origin', jsonb_build_object('row', r, 'col', c),
      'cells', to_jsonb(ship_cells),
      'hits', '[]'::jsonb
    ));
  end loop;

  update public.boards
  set ships_json = normalized, is_ready = true, last_seen_at = now()
  where match_id = m.id and user_id = uid;

  if m.player1_id = uid then
    update public.matches set player1_ready = true where id = m.id returning * into m;
  else
    update public.matches set player2_ready = true where id = m.id returning * into m;
  end if;

  if m.player1_ready and m.player2_ready then
    update public.matches
    set status = 'playing', current_turn = first_player_id, turn_number = 1,
        turn_ends_at = public.turn_deadline(m)
    where id = m.id;
  end if;
end;
$$;

-- Atışın kendisi. Doğrulamalar çağıranda (make_move / claim_timeout) yapılır; istemciye kapalı.
create or replace function public.apply_shot(p_match_id uuid, p_shooter uuid, p_x integer, p_y integer, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
  target uuid;
  ships jsonb;
  cell integer := p_y * 10 + p_x;
  idx integer;
  ship jsonb;
  hit_ship integer := null;
  result text := 'miss';
  sunk jsonb := null;
  sunk_count integer;
  finished boolean := false;
begin
  select * into m from public.matches where id = p_match_id;
  target := public.opponent_of(m, p_shooter);
  select b.ships_json into ships from public.boards b
  where b.match_id = m.id and b.user_id = target for update;

  for idx in 0 .. jsonb_array_length(ships) - 1 loop
    if (ships -> idx -> 'cells') @> to_jsonb(cell) then
      hit_ship := idx;
    end if;
  end loop;

  if hit_ship is not null then
    ships := jsonb_set(ships, array[hit_ship::text, 'hits'], (ships -> hit_ship -> 'hits') || to_jsonb(cell));
    ship := ships -> hit_ship;
    if jsonb_array_length(ship -> 'hits') >= jsonb_array_length(ship -> 'cells') then
      result := 'sunk';
      sunk := jsonb_build_object('ship', ship -> 'ship', 'orientation', ship -> 'orientation', 'origin', ship -> 'origin');
    else
      result := 'hit';
    end if;
    update public.boards set ships_json = ships where match_id = m.id and user_id = target;
  end if;

  insert into public.moves (match_id, shooter_id, x, y, result, sunk_ship, auto, turn_number)
  values (m.id, p_shooter, p_x, p_y, result, sunk, p_auto, m.turn_number);

  select count(*) into sunk_count from public.moves mv
  where mv.match_id = m.id and mv.shooter_id = p_shooter and mv.result = 'sunk';

  if sunk_count >= 5 then
    perform public.finish_match(m.id, p_shooter, 'allSunk');
    finished := true;
  elsif result <> 'miss' and m.extra_shot_on_hit then
    -- Aynı oyuncu tekrar ateş eder; tur saati sıfırlanmaz (motorla aynı).
    null;
  else
    update public.matches
    set current_turn = target, turn_number = turn_number + 1, turn_ends_at = public.turn_deadline(m)
    where id = m.id;
  end if;

  return jsonb_build_object(
    'x', p_x, 'y', p_y, 'result', result, 'sunk_ship', sunk, 'auto', p_auto, 'finished', finished
  );
end;
$$;

-- Oyuncunun atışı: sıra, faz, sınırlar ve aynı kareye ikinci atış sunucuda doğrulanır.
create or replace function public.make_move(p_match_id uuid, p_x integer, p_y integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status <> 'playing' then
    raise exception 'wrong_phase' using errcode = 'P0001';
  end if;
  if m.current_turn <> uid then
    raise exception 'not_your_turn' using errcode = 'P0001';
  end if;
  if p_x is null or p_y is null or p_x not between 0 and 9 or p_y not between 0 and 9 then
    raise exception 'out_of_bounds' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.moves mv
    where mv.match_id = m.id and mv.shooter_id = uid and mv.x = p_x and mv.y = p_y
  ) then
    raise exception 'already_fired' using errcode = 'P0001';
  end if;
  update public.boards set last_seen_at = now() where match_id = m.id and user_id = uid;
  return public.apply_shot(m.id, uid, p_x, p_y, false);
end;
$$;

-- Tur süresi dolduysa herhangi bir oyuncu çağırabilir (genelde bekleyen taraf).
-- Süre dolmadıysa hiçbir şey yapmaz ve null döner.
create or replace function public.claim_timeout(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
  cell integer;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status <> 'playing' or m.turn_ends_at is null or m.turn_ends_at > now() then
    return null;
  end if;
  if m.timeout_policy = 'skipTurn' then
    update public.matches
    set current_turn = public.opponent_of(m, m.current_turn), turn_number = turn_number + 1,
        turn_ends_at = public.turn_deadline(m)
    where id = m.id;
    return jsonb_build_object('skipped', true);
  end if;
  select g.i into cell from generate_series(0, 99) as g(i)
  where not exists (
    select 1 from public.moves mv
    where mv.match_id = m.id and mv.shooter_id = m.current_turn and mv.y * 10 + mv.x = g.i
  )
  order by random() limit 1;
  return public.apply_shot(m.id, m.current_turn, cell % 10, cell / 10, true);
end;
$$;

create or replace function public.resign_match(p_match_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status = 'finished' then
    return;
  end if;
  perform public.finish_match(m.id, public.opponent_of(m, uid), 'resign');
end;
$$;

-- Bağlantı nabzı: oyundayken istemci 15 sn'de bir çağırır.
create or replace function public.heartbeat(p_match_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.boards set last_seen_at = now()
  where match_id = p_match_id and user_id = auth.uid()
$$;

-- Rakip 60 sn'dir nabız vermiyorsa hükmen galibiyet. Sunucu kendi kaydına bakar, istemciye güvenmez.
create or replace function public.claim_disconnect_win(p_match_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
  opponent_seen timestamptz;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status = 'finished' then
    return false;
  end if;
  update public.boards set last_seen_at = now() where match_id = m.id and user_id = uid;
  select b.last_seen_at into opponent_seen from public.boards b
  where b.match_id = m.id and b.user_id = public.opponent_of(m, uid);
  if opponent_seen > now() - interval '60 seconds' then
    return false;
  end if;
  perform public.finish_match(m.id, uid, 'disconnect');
  return true;
end;
$$;

-- Rövanş: iki oyuncu da isteyince yeni maç açılır, ilk atış sırası diğer oyuncuya geçer.
-- Dönüş: yeni maçın kimliği ya da (rakip henüz istemediyse) null.
create or replace function public.request_rematch(p_match_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  m public.matches;
  new_id uuid;
  starter uuid;
begin
  m := public.lock_match_for(p_match_id, uid);
  if m.status <> 'finished' then
    raise exception 'wrong_phase' using errcode = 'P0001';
  end if;
  if m.rematch_match_id is not null then
    return m.rematch_match_id;
  end if;
  if m.rematch_requested_by is null or m.rematch_requested_by = uid then
    update public.matches set rematch_requested_by = uid where id = m.id;
    return null;
  end if;
  starter := public.opponent_of(m, m.first_player_id);
  new_id := public.create_match(starter, public.opponent_of(m, starter));
  update public.matches
  set turn_seconds = m.turn_seconds, extra_shot_on_hit = m.extra_shot_on_hit, timeout_policy = m.timeout_policy
  where id = new_id;
  update public.matches set rematch_match_id = new_id where id = m.id;
  return new_id;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 7. TEMİZLİK (500 MB kotası)
-- -------------------------------------------------------------------------------------

-- 30 günden eski bitmiş maçları (boards/moves cascade ile) siler; 7 gündür hareketsiz kalmış
-- yarım maçları ve bayat sıra kayıtlarını da temizler. Silinen maç sayısını döner.
create or replace function public.cleanup_old_matches()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
  abandoned integer;
begin
  delete from public.matches where status = 'finished' and updated_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  delete from public.matches where status <> 'finished' and updated_at < now() - interval '7 days';
  get diagnostics abandoned = row_count;
  delete from public.matchmaking_queue where joined_at < now() - interval '1 hour';
  return removed + abandoned;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 8. YETKİLER VE RLS
-- Varsayılan Supabase yetkileri geri alınır, yalnızca gerekenler verilir. Yazma işlemlerinin
-- neredeyse tamamı yukarıdaki SECURITY DEFINER fonksiyonlardan geçer.
-- -------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.messages enable row level security;
alter table public.matchmaking_queue enable row level security;
alter table public.matches enable row level security;
alter table public.boards enable row level security;
alter table public.moves enable row level security;

revoke all on public.profiles, public.friendships, public.messages, public.matchmaking_queue,
  public.matches, public.boards, public.moves from anon, authenticated;

-- profiles: herkes (girişli) okur; yalnızca kendi avatarını değiştirir. Ad değişikliği set_username ile.
-- anon yalnızca keep-alive isteği içindir ve politika olmadığından boş liste görür.
grant select on public.profiles to anon, authenticated;
grant update (avatar_url) on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- friendships: taraflar görür; engel kaydını yalnızca engelleyen görür. Değişiklik fonksiyonlarla.
grant select on public.friendships to authenticated;
create policy friendships_select on public.friendships for select to authenticated
  using (
    (requester_id = auth.uid() or addressee_id = auth.uid())
    and (status <> 'blocked' or requester_id = auth.uid())
  );

-- messages: yalnızca arkadaşlar arası; okundu bilgisini yalnızca alıcı değiştirir.
grant select on public.messages to authenticated;
grant insert (receiver_id, content) on public.messages to authenticated;
grant update (is_read) on public.messages to authenticated;
create policy messages_select on public.messages for select to authenticated
  using (sender_id = auth.uid() or receiver_id = auth.uid());
create policy messages_insert on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and is_read = false
    and not public.is_guest_session()
    and public.are_friends(sender_id, receiver_id)
  );
create policy messages_mark_read on public.messages for update to authenticated
  using (receiver_id = auth.uid()) with check (receiver_id = auth.uid());

-- matchmaking_queue: kendi satırını görür; ekleme find_match ile, çıkış leave_queue ile.
grant select on public.matchmaking_queue to authenticated;
create policy queue_select_own on public.matchmaking_queue for select to authenticated
  using (user_id = auth.uid());

-- matches: oyuncular okur; değişiklik yalnızca fonksiyonlarla.
grant select on public.matches to authenticated;
create policy matches_select on public.matches for select to authenticated
  using (auth.uid() in (player1_id, player2_id));

-- boards: her oyuncu YALNIZCA kendi tahtasını okur. Rakibin ships_json'u hiçbir koşulda dönmez.
grant select on public.boards to authenticated;
create policy boards_select_own on public.boards for select to authenticated
  using (user_id = auth.uid());

-- moves: maçın oyuncuları okur; ekleme yalnızca make_move / claim_timeout ile.
grant select on public.moves to authenticated;
create policy moves_select on public.moves for select to authenticated
  using (public.is_match_player(match_id));

-- Fonksiyonlar: Postgres varsayılan olarak herkese EXECUTE verir; önce hepsini kapat, sonra aç.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.is_username_available(text),
  public.upgrade_profile(text),
  public.set_username(text),
  public.send_friend_request(text),
  public.respond_friend_request(uuid, boolean),
  public.remove_friendship(uuid),
  public.block_user(uuid),
  public.find_match(),
  public.leave_queue(),
  public.place_ships(uuid, jsonb),
  public.make_move(uuid, integer, integer),
  public.claim_timeout(uuid),
  public.resign_match(uuid),
  public.heartbeat(uuid),
  public.claim_disconnect_win(uuid),
  public.request_rematch(uuid)
to authenticated;
grant execute on function public.is_username_available(text) to anon;

-- RLS politikalarının çağırdığı yardımcılar (kendi içlerinde güvenli, yalnızca evet/hayır döner).
grant execute on function
  public.is_match_player(uuid),
  public.are_friends(uuid, uuid),
  public.is_guest_session()
to authenticated;

-- -------------------------------------------------------------------------------------
-- 9. REALTIME
-- -------------------------------------------------------------------------------------

-- Postgres Changes: maç güncellemeleri, hamleler, özel mesajlar, arkadaşlık istekleri.
-- (boards bilerek yok: gemi verisi ve nabız yayınlanmaz.)
alter publication supabase_realtime add table
  public.matches, public.moves, public.messages, public.friendships;

-- Özel (private) kanallar. Realtime ayarlarında "Allow public access" kapalı olmalı:
--   'online'       → herkesin çevrimiçi / oyunda durumu (Presence)
--   'user:<uuid>'  → yalnızca o kullanıcı: eşleşme, özel mesaj ve arkadaşlık bildirimleri
--                    (Postgres Changes; satırlar ayrıca tablo RLS'iyle süzülür)
--   'match:<uuid>' → maç güncellemeleri ve hamleler (Postgres Changes), maç içi sohbet
--                    (Broadcast, veritabanına yazılmaz) ve bağlantı durumu (Presence)
create or replace function public.can_use_realtime_topic(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  match_id uuid;
begin
  if p_topic = 'online' then
    return auth.uid() is not null;
  end if;
  if p_topic like 'user:%' then
    return p_topic = 'user:' || auth.uid()::text;
  end if;
  if p_topic like 'match:%' then
    begin
      match_id := substring(p_topic from 7)::uuid;
    exception when invalid_text_representation then
      return false;
    end;
    return public.is_match_player(match_id);
  end if;
  return false;
end;
$$;
grant execute on function public.can_use_realtime_topic(text) to authenticated;

create policy realtime_receive on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.can_use_realtime_topic((select realtime.topic()))
  );
create policy realtime_send on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.can_use_realtime_topic((select realtime.topic()))
  );

-- -------------------------------------------------------------------------------------
-- 10. ZAMANLANMIŞ TEMİZLİK (pg_cron)
-- pg_cron Supabase ücretsiz planda var. Eklenti açık değilse bu blok uyarı verip geçer;
-- o durumda panelden Database → Extensions → pg_cron açılıp bu blok tekrar çalıştırılır.
-- -------------------------------------------------------------------------------------
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('cleanup-old-matches', '30 3 * * *', 'select public.cleanup_old_matches()');
exception when others then
  raise notice 'pg_cron kurulamadı (%). Temizlik için panelden pg_cron eklentisini açın.', sqlerrm;
end;
$$;
