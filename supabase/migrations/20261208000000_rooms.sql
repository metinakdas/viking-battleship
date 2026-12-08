-- =====================================================================================
-- Oda kodu ile arkadaşla oynama (gerçek sunucu)
--
-- Önceden oda akışı tamamen cihazdaydı: kod başka cihazda bilinmediği için karşıya bir bot
-- "kurucu" uyduruluyordu. Artık oda burada tutulur:
--   * create_room → sunucu benzersiz 6 karakterlik kod üretir, kurucu odaya girer.
--   * join_room   → kodla ikinci oyuncu girer (oda üyesiyse aynı odayı yeniden döner).
--   * set_room_ready / update_room_settings / kick_room_player / leave_room / start_room_game
-- Her değişiklik iki oyuncunun 'user:<id>' kanalına odanın son hâliyle (Broadcast) gider;
-- atılan ya da kapanan odadaki oyuncu da bildirimi alır. Oda sohbeti 'room:<KOD>' kanalında
-- (Broadcast, veritabanına yazılmaz), kanala yalnızca odanın iki oyuncusu girebilir.
-- İstemci tabloyu doğrudan okumaz/yazmaz: her şey fonksiyonlardan geçer.
-- =====================================================================================

create table public.rooms (
  code               text primary key check (code ~ '^[A-Z0-9]{6}$'),
  host_id            uuid not null references public.profiles (id) on delete cascade,
  guest_id           uuid references public.profiles (id) on delete set null,
  host_ready         boolean not null default false,
  guest_ready        boolean not null default false,
  turn_seconds       integer not null default 30 check (turn_seconds between 0 and 600),
  extra_shot_on_hit  boolean not null default false,
  timeout_policy     text not null default 'randomShot' check (timeout_policy in ('randomShot', 'skipTurn')),
  status             text not null default 'waiting' check (status in ('waiting', 'inGame', 'closed')),
  match_id           uuid references public.matches (id) on delete set null,
  -- Kurucunun attığı oyuncular aynı odaya geri giremez.
  kicked             uuid[] not null default '{}',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint rooms_distinct_players check (guest_id is null or guest_id <> host_id)
);
create index rooms_host_idx on public.rooms (host_id, status);
create index rooms_guest_idx on public.rooms (guest_id, status);
create index rooms_cleanup_idx on public.rooms (updated_at);

create trigger rooms_touch_updated_at
  before update on public.rooms
  for each row execute function public.touch_updated_at();

alter table public.rooms enable row level security;
revoke all on public.rooms from public, anon, authenticated;

-- -------------------------------------------------------------------------------------
-- YARDIMCILAR (private: API'ye açık değil)
-- -------------------------------------------------------------------------------------

-- Bu kadar süredir hareketsiz oda yok sayılır (sekme kapanmış, kurucu gitmiş).
create or replace function private.room_live(r public.rooms)
returns boolean language sql stable set search_path = '' as $$
  select r.status <> 'closed' and r.updated_at > now() - interval '2 hours'
$$;
revoke all on function private.room_live(public.rooms) from public, anon, authenticated;

-- İstemcinin Room tipiyle aynı biçim (src/services/room/types.ts).
create or replace function private.room_json(r public.rooms)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'hostId', r.host_id,
    'status', r.status,
    'gameId', r.match_id,
    -- İstemci, bildirim ile RPC yanıtı ters sırada gelirse eskisini atmak için kullanır.
    'updatedAt', r.updated_at,
    'settings', jsonb_build_object(
      'turnSeconds', r.turn_seconds,
      'extraShotOnHit', r.extra_shot_on_hit,
      'timeoutPolicy', r.timeout_policy
    ),
    'players', case when r.status = 'closed' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'player', jsonb_build_object(
          'id', p.id, 'displayName', p.username, 'avatar', p.avatar_url, 'isGuest', p.is_guest
        ),
        'ready', case when p.id = r.host_id then r.host_ready else r.guest_ready end
      ) order by (p.id = r.host_id) desc)
      from public.profiles p
      where p.id = r.host_id or p.id = r.guest_id
    ), '[]'::jsonb) end
  )
$$;
revoke all on function private.room_json(public.rooms) from public, anon, authenticated;

-- Oyuncunun bekleyen diğer odalarından çıkması (yeni oda kurarken / başka odaya girerken).
create or replace function private.leave_waiting_rooms(p_uid uuid, p_except text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.rooms
  set status = 'closed', guest_id = null, host_ready = false, guest_ready = false
  where host_id = p_uid and status = 'waiting' and code is distinct from p_except;
  update public.rooms
  set guest_id = null, guest_ready = false
  where guest_id = p_uid and status = 'waiting' and code is distinct from p_except;
end;
$$;
revoke all on function private.leave_waiting_rooms(uuid, text) from public, anon, authenticated;

-- Kodu bulup kilitler; çağıran odada değilse 'not_in_room', oda kapandıysa 'not_found'.
create or replace function private.lock_room_for(p_code text, p_uid uuid)
returns public.rooms language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms;
begin
  select * into r from public.rooms where code = upper(btrim(coalesce(p_code, ''))) for update;
  if r.code is null or not private.room_live(r) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_uid is distinct from r.host_id and p_uid is distinct from r.guest_id then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;
  return r;
end;
$$;
revoke all on function private.lock_room_for(text, uuid) from public, anon, authenticated;

create or replace function private.check_room_settings(p_turn_seconds integer, p_policy text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_turn_seconds is null or p_turn_seconds not between 0 and 600
    or p_policy is null or p_policy not in ('randomShot', 'skipTurn') then
    raise exception 'invalid_settings' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function private.check_room_settings(integer, text) from public, anon, authenticated;

-- -------------------------------------------------------------------------------------
-- BİLDİRİM: oda her değiştiğinde ilgili oyunculara son hâli
-- -------------------------------------------------------------------------------------
create or replace function private.notify_room_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb := private.room_json(new);
  target uuid;
begin
  for target in
    select distinct t from unnest(array[new.host_id, new.guest_id, old.guest_id]) as t
    where t is not null
  loop
    begin
      perform realtime.send(
        payload => payload, event => 'room', topic => 'user:' || target::text, private => true);
    exception when others then
      -- Bildirim gitmese de oda işlemi tamamlanmalı (istemci yeniden katılarak eşitlenir).
      raise warning 'room broadcast failed: %', sqlerrm;
    end;
  end loop;
  return null;
end;
$$;
revoke all on function private.notify_room_change() from public, anon, authenticated;

create trigger rooms_notify
  after update on public.rooms
  for each row execute function private.notify_room_change();

-- -------------------------------------------------------------------------------------
-- API
-- -------------------------------------------------------------------------------------

create or replace function public.create_room(
  p_turn_seconds integer, p_extra_shot boolean, p_timeout_policy text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  existing public.rooms;
  r public.rooms;
  attempt integer := 0;
begin
  perform private.check_room_settings(p_turn_seconds, p_timeout_policy);
  perform private.hit_rate_limit(uid, 'room_create', 30, interval '1 hour');
  perform private.leave_waiting_rooms(uid, null);
  loop
    attempt := attempt + 1;
    if attempt > 20 then
      raise exception 'unknown' using errcode = 'P0001';
    end if;
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1), '')
      into candidate from generate_series(1, 6);
    select * into existing from public.rooms where code = candidate for update;
    if existing.code is null then
      exit;
    end if;
    if not private.room_live(existing) then
      -- Eski/kapalı odanın kodu yeniden kullanılabilir.
      delete from public.rooms where code = candidate;
      exit;
    end if;
  end loop;
  insert into public.rooms (code, host_id, turn_seconds, extra_shot_on_hit, timeout_policy)
  values (candidate, uid, p_turn_seconds, coalesce(p_extra_shot, false), p_timeout_policy)
  returning * into r;
  return private.room_json(r);
end;
$$;

-- Kodla katıl. Zaten odadaysan (sayfa yenilendi) odanın son hâlini döner.
create or replace function public.join_room(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms;
begin
  select * into r from public.rooms where code = upper(btrim(coalesce(p_code, ''))) for update;
  if r.code is not null and private.room_live(r) and uid in (r.host_id, r.guest_id) then
    return private.room_json(r);
  end if;
  -- Kod tahminiyle başkalarının odalarına girilmesin.
  perform private.hit_rate_limit(uid, 'room_join', 40, interval '1 hour');
  if r.code is null or r.status <> 'waiting' or not private.room_live(r) or uid = any (r.kicked) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.guest_id is not null then
    raise exception 'full' using errcode = 'P0001';
  end if;
  perform private.leave_waiting_rooms(uid, r.code);
  update public.rooms set guest_id = uid, guest_ready = false where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

-- Kurucu çıkarsa oda kapanır; misafir çıkarsa yeri boşalır.
create or replace function public.leave_room(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms;
begin
  select * into r from public.rooms where code = upper(btrim(coalesce(p_code, ''))) for update;
  if r.code is null or r.status <> 'waiting' then
    return;
  end if;
  if r.host_id = uid then
    update public.rooms
    set status = 'closed', guest_id = null, host_ready = false, guest_ready = false
    where code = r.code;
  elsif r.guest_id = uid then
    update public.rooms set guest_id = null, guest_ready = false where code = r.code;
  end if;
end;
$$;

create or replace function public.set_room_ready(p_code text, p_ready boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
begin
  if r.status <> 'waiting' then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.host_id = uid then
    update public.rooms set host_ready = coalesce(p_ready, false) where code = r.code
    returning * into r;
  else
    update public.rooms set guest_ready = coalesce(p_ready, false) where code = r.code
    returning * into r;
  end if;
  return private.room_json(r);
end;
$$;

-- Ayar değişince iki tarafın hazır durumu sıfırlanır: herkes yeni ayarı görüp onaylasın.
create or replace function public.update_room_settings(
  p_code text, p_turn_seconds integer, p_extra_shot boolean, p_timeout_policy text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
begin
  if r.status <> 'waiting' then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.host_id <> uid then
    raise exception 'not_host' using errcode = 'P0001';
  end if;
  perform private.check_room_settings(p_turn_seconds, p_timeout_policy);
  update public.rooms
  set turn_seconds = p_turn_seconds, extra_shot_on_hit = coalesce(p_extra_shot, false),
      timeout_policy = p_timeout_policy, host_ready = false, guest_ready = false
  where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

create or replace function public.kick_room_player(p_code text, p_target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
begin
  if r.status <> 'waiting' then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.host_id <> uid then
    raise exception 'not_host' using errcode = 'P0001';
  end if;
  if p_target is null or r.guest_id is distinct from p_target then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;
  update public.rooms
  set guest_id = null, guest_ready = false, kicked = array_append(kicked, p_target)
  where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

-- Kurucu başlatır: maç açılır (ilk ateş eden rastgele), odanın ayarları maça yazılır.
create or replace function public.start_room_game(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
  first_id uuid;
  second_id uuid;
  new_id uuid;
begin
  if r.status <> 'waiting' then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.host_id <> uid then
    raise exception 'not_host' using errcode = 'P0001';
  end if;
  if r.guest_id is null or not r.host_ready or not r.guest_ready then
    raise exception 'not_ready' using errcode = 'P0001';
  end if;
  if private.match_quota_exceeded(uid) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if random() < 0.5 then
    first_id := r.host_id;
    second_id := r.guest_id;
  else
    first_id := r.guest_id;
    second_id := r.host_id;
  end if;
  new_id := public.create_match(first_id, second_id);
  update public.matches
  set turn_seconds = r.turn_seconds, extra_shot_on_hit = r.extra_shot_on_hit,
      timeout_policy = r.timeout_policy
  where id = new_id;
  update public.rooms set status = 'inGame', match_id = new_id where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

grant execute on function
  public.create_room(integer, boolean, text),
  public.join_room(text),
  public.leave_room(text),
  public.set_room_ready(text, boolean),
  public.update_room_settings(text, integer, boolean, text),
  public.kick_room_player(text, uuid),
  public.start_room_game(text)
to authenticated;

-- -------------------------------------------------------------------------------------
-- REALTIME: 'room:<KOD>' sohbet kanalı yalnızca odanın iki oyuncusuna açık
-- -------------------------------------------------------------------------------------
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
  if p_topic like 'room:%' then
    return exists (
      select 1 from public.rooms r
      where r.code = substring(p_topic from 6)
        and r.status = 'waiting'
        and auth.uid() in (r.host_id, r.guest_id)
    );
  end if;
  return false;
end;
$$;

-- -------------------------------------------------------------------------------------
-- TEMİZLİK: bir günden eski odalar
-- -------------------------------------------------------------------------------------
do $$
begin
  perform cron.schedule('cleanup-rooms', '45 3 * * *',
    $q$delete from public.rooms where updated_at < now() - interval '1 day'$q$);
exception when others then
  raise notice 'oda temizliği zamanlanamadı (%).', sqlerrm;
end;
$$;
