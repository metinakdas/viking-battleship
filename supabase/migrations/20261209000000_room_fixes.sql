-- =====================================================================================
-- Oda ve maç düzeltmeleri (genel test turundan)
--
--   * Süre dolunca atılan rastgele atış isabet etse de sıra geçer. Önceden "isabette tekrar ateş"
--     açıkken sıra aynı oyuncuda, tur saati geçmişte kalıyordu: istemci her saniye yeni zaman aşımı
--     istiyor, ıska gelene kadar otomatik atış zincirleniyordu (istemci motoruyla aynı kural).
--   * Oda nabzı: üyeler join_room'u ~10 sn'de bir çağırır (aynı zamanda kaçan bildirimi telafi eder).
--     90 sn'dir görünmeyen misafirin yeri boşalır (sekmeyi kapatan "hayalet" misafir yeni gelene yer
--     bırakır); 2 dk'dır görünmeyen kurucunun odası kapanmış sayılır (misafir takılı kalmaz).
--   * Sıra numarası (version): bildirim ile RPC yanıtı ters sırada gelirse istemci eskisini atar.
--     Önceden now() kullanılıyordu (işlemin başlangıcı: kilit bekleyen işlem "eski" görünüyordu).
--     Yalnızca nabız değişen güncelleme sürüm artırmaz ve bildirim göndermez (Realtime kotası).
--   * Hız sınırı: hazır / ayar / atma dakikada 60; nabız/yeniden katılma dakikada 40. Değişmeyen
--     değer yazılmaz.
--   * Kilitlenme: create_room ve odaya yeni giriş danışma kilidiyle sıraya girer (iki kurucu aynı
--     anda birbirinin odasına girerken karşılıklı satır kilidi oluşmasın).
--   * Oda sohbeti kanalı misafire özel: 'room:<KOD>:<misafir id>'. Atılan ya da çıkan oyuncu eski
--     kanalda kalsa bile yeni misafirin konuşmasına karışamaz.
--   * Maçı biten odanın linki artık bitmiş maça götürmez: oda kapanmış sayılır.
--   * Odadan oyun başlarken iki oyuncunun yarım kalmış başka maçları teslim sayılır (aynı anda iki
--     aktif maç kalmasın; find_match eskisine dönmesin).
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. ZAMAN AŞIMI ATIŞI
-- -------------------------------------------------------------------------------------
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
  elsif result <> 'miss' and m.extra_shot_on_hit and not p_auto then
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

-- -------------------------------------------------------------------------------------
-- 2. ODA: SÜRÜM, NABIZ
-- -------------------------------------------------------------------------------------
alter table public.rooms
  add column version bigint not null default 0,
  add column host_seen_at timestamptz not null default now(),
  add column guest_seen_at timestamptz not null default now();

-- Oyuncuların gördüğü bir şey değiştiyse sürüm artar (yalnızca nabız değiştiyse artmaz).
create or replace function private.rooms_bump_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (old.guest_id, old.host_ready, old.guest_ready, old.turn_seconds, old.extra_shot_on_hit,
      old.timeout_policy, old.status, old.match_id)
     is distinct from
     (new.guest_id, new.host_ready, new.guest_ready, new.turn_seconds, new.extra_shot_on_hit,
      new.timeout_policy, new.status, new.match_id) then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
revoke all on function private.rooms_bump_version() from public, anon, authenticated;

create trigger rooms_bump_version
  before update on public.rooms
  for each row execute function private.rooms_bump_version();

-- Bildirim yalnızca sürüm değişince (nabız güncellemeleri yayın üretmez).
drop trigger rooms_notify on public.rooms;
create trigger rooms_notify
  after update on public.rooms
  for each row when (new.version is distinct from old.version)
  execute function private.notify_room_change();

-- Bu süredir nabız vermeyen misafirin yeri başkasına verilebilir.
create or replace function private.room_guest_grace()
returns interval language sql immutable set search_path = '' as $$
  select interval '90 seconds'
$$;
revoke all on function private.room_guest_grace() from public, anon, authenticated;

-- Oda yaşıyor mu: kapanmamış, 2 saat içinde değişmiş, bekliyorsa kurucu 2 dk içinde görünmüş,
-- oyunu başladıysa maç bitmemiş.
create or replace function private.room_live(r public.rooms)
returns boolean language sql stable set search_path = '' as $$
  select r.status <> 'closed'
    and r.updated_at > now() - interval '2 hours'
    and (r.status <> 'waiting' or r.host_seen_at > now() - interval '2 minutes')
    and not exists (
      select 1 from public.matches mt where mt.id = r.match_id and mt.status = 'finished'
    )
$$;

create or replace function private.room_json(r public.rooms)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code,
    'hostId', r.host_id,
    'status', case when private.room_live(r) or r.status = 'closed' then r.status else 'closed' end,
    'gameId', r.match_id,
    'version', r.version,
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

-- -------------------------------------------------------------------------------------
-- 3. API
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
  perform pg_advisory_xact_lock(hashtext('amiral_batti_rooms'));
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

-- Kodla katıl. Üye için aynı zamanda nabız ve eşitleme: odanın son hâlini döner; kurucunun
-- çağrısı süresi geçmiş (hayalet) misafiri çıkarır.
create or replace function public.join_room(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  code_in text := upper(btrim(coalesce(p_code, '')));
  r public.rooms;
  ghost boolean;
begin
  select * into r from public.rooms where code = code_in;
  if r.code is not null and private.room_live(r) and uid in (r.host_id, r.guest_id) then
    perform private.hit_rate_limit(uid, 'room_sync', 40, interval '1 minute');
    select * into r from public.rooms where code = code_in for update;
    if r.status = 'waiting' and r.host_id = uid then
      ghost := r.guest_id is not null and r.guest_seen_at < now() - private.room_guest_grace();
      update public.rooms
      set host_seen_at = now(),
          guest_id = case when ghost then null else guest_id end,
          guest_ready = case when ghost then false else guest_ready end
      where code = r.code
      returning * into r;
    elsif r.status = 'waiting' and r.guest_id = uid then
      update public.rooms set guest_seen_at = now() where code = r.code returning * into r;
    end if;
    if uid in (r.host_id, r.guest_id) then
      return private.room_json(r);
    end if;
  end if;

  -- Kod tahminiyle başkalarının odalarına girilmesin.
  perform private.hit_rate_limit(uid, 'room_join', 40, interval '1 hour');
  perform pg_advisory_xact_lock(hashtext('amiral_batti_rooms'));
  select * into r from public.rooms where code = code_in for update;
  if r.code is null or r.status <> 'waiting' or not private.room_live(r) or uid = any (r.kicked) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if uid = r.host_id or uid = r.guest_id then
    return private.room_json(r);
  end if;
  if r.guest_id is not null and r.guest_seen_at >= now() - private.room_guest_grace() then
    raise exception 'full' using errcode = 'P0001';
  end if;
  perform private.leave_waiting_rooms(uid, r.code);
  update public.rooms
  set guest_id = uid, guest_ready = false, guest_seen_at = now()
  where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

create or replace function public.set_room_ready(p_code text, p_ready boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
  want boolean := coalesce(p_ready, false);
begin
  if r.status <> 'waiting' then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform private.hit_rate_limit(uid, 'room_action', 60, interval '1 minute');
  if r.host_id = uid then
    if r.host_ready is distinct from want then
      update public.rooms set host_ready = want, host_seen_at = now() where code = r.code
      returning * into r;
    end if;
  elsif r.guest_ready is distinct from want then
    update public.rooms set guest_ready = want, guest_seen_at = now() where code = r.code
    returning * into r;
  end if;
  return private.room_json(r);
end;
$$;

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
  perform private.hit_rate_limit(uid, 'room_action', 60, interval '1 minute');
  if (r.turn_seconds, r.extra_shot_on_hit, r.timeout_policy)
     is distinct from (p_turn_seconds, coalesce(p_extra_shot, false), p_timeout_policy) then
    update public.rooms
    set turn_seconds = p_turn_seconds, extra_shot_on_hit = coalesce(p_extra_shot, false),
        timeout_policy = p_timeout_policy, host_ready = false, guest_ready = false,
        host_seen_at = now()
    where code = r.code
    returning * into r;
  end if;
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
  perform private.hit_rate_limit(uid, 'room_action', 60, interval '1 minute');
  update public.rooms
  set guest_id = null, guest_ready = false, kicked = array_append(kicked, p_target),
      host_seen_at = now()
  where code = r.code
  returning * into r;
  return private.room_json(r);
end;
$$;

-- Oyun başlar: iki oyuncunun yarım kalmış başka maçları teslim sayılır.
create or replace function public.start_room_game(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  r public.rooms := private.lock_room_for(p_code, uid);
  first_id uuid;
  second_id uuid;
  new_id uuid;
  old public.matches;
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

  for old in
    select * from public.matches m
    where m.status <> 'finished'
      and (m.player1_id in (r.host_id, r.guest_id) or m.player2_id in (r.host_id, r.guest_id))
    for update
  loop
    if old.player1_id in (r.host_id, r.guest_id) and old.player2_id in (r.host_id, r.guest_id) then
      -- İkisinin arasındaki eski maç: kimse kazanmış sayılmaz.
      update public.matches
      set status = 'finished', finish_reason = 'resign', winner_id = null, turn_ends_at = null
      where id = old.id;
    elsif old.player1_id in (r.host_id, r.guest_id) then
      perform public.finish_match(old.id, old.player2_id, 'resign');
    else
      perform public.finish_match(old.id, old.player1_id, 'resign');
    end if;
  end loop;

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

-- -------------------------------------------------------------------------------------
-- 4. REALTIME: oda sohbeti 'room:<KOD>:<misafir id>' (yalnızca şu anki iki oyuncu)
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
      where r.code = split_part(p_topic, ':', 2)
        and r.guest_id::text = split_part(p_topic, ':', 3)
        and r.status = 'waiting'
        and auth.uid() in (r.host_id, r.guest_id)
    );
  end if;
  return false;
end;
$$;
