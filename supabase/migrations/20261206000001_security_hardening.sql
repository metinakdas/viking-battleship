-- =====================================================================================
-- Güvenlik sıkılaştırması
--
--   * Yeni fonksiyonlar kimseye kendiliğinden EXECUTE vermez; yetki her fonksiyona tek tek verilir.
--   * RLS yardımcıları API'ye açık olmayan 'private' şemasında: are_friends artık
--     /rest/v1/rpc ile çağrılıp iki kişinin arkadaş olup olmadığı sorgulanamaz.
--   * Hız sınırları: özel mesaj, arkadaşlık işlemleri ve maç açma (500 MB kotası, Realtime kotası).
--   * Temizlik: 90 günden eski özel mesajlar, 30 gündür oynamayan misafirler, eski sayaçlar.
--   * Rövanş yalnızca maç sonu ekranı açıkken ve iki oyuncu da boştayken açılır.
--   * Süresi dolmuş turda atış yapılamaz.
--   * Tek atış yapılmadan biten maç istatistiğe yazılmaz (iki hesapla galibiyet toplama).
--   * Kullanıcı adlarında görünmez/yön değiştiren karakterler reddedilir; misafir, bir hesabın
--     adını birebir alamaz.
--   * Engellenen taraf, arkadaşlık isteğinin yanıtından engellendiğini anlayamaz.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. VARSAYILAN YETKİLER
-- Postgres her yeni fonksiyona PUBLIC için EXECUTE verir, Supabase de anon/authenticated'a.
-- Bundan sonra (bu dosyada dahil) oluşturulan fonksiyonlar kapalı başlar.
-- -------------------------------------------------------------------------------------
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Toplu revoke'tan sonra oluşturulduğu için anon da çağırabiliyordu (zararsız ama gereksiz).
revoke execute on function public.can_use_realtime_topic(text) from public, anon;

-- -------------------------------------------------------------------------------------
-- 2. PRIVATE ŞEMA: API'ye açık olmayan yardımcılar ve hız sınırı sayaçları
-- PostgREST yalnızca public şemasını sunar; buradaki fonksiyonlar RLS içinden çağrılabilir
-- ama /rest/v1/rpc ile çağrılamaz.
-- -------------------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and least(f.requester_id, f.addressee_id) = least(p_a, p_b)
      and greatest(f.requester_id, f.addressee_id) = greatest(p_a, p_b)
  )
$$;
revoke all on function private.are_friends(uuid, uuid) from public, anon;
grant execute on function private.are_friends(uuid, uuid) to authenticated;

alter policy messages_insert on public.messages
  with check (
    sender_id = auth.uid()
    and is_read = false
    and not public.is_guest_session()
    and private.are_friends(sender_id, receiver_id)
  );

-- Herkese açık RPC olarak arkadaşlık grafiğini sızdırıyordu.
drop function public.are_friends(uuid, uuid);

-- Sabit pencereli sayaç: (kullanıcı, işlem, pencere başlangıcı) başına bir satır.
create table private.rate_limits (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  action        text not null,
  window_start  timestamptz not null,
  hits          integer not null default 1,
  primary key (user_id, action, window_start)
);
alter table private.rate_limits enable row level security;
revoke all on private.rate_limits from public, anon, authenticated;

-- Sayacı bir artırır; pencere içindeki sınır aşıldıysa 'rate_limited' fırlatır
-- (hata işlemi geri aldığı için sayaç sınırda kalır).
create or replace function private.hit_rate_limit(
  p_user uuid, p_action text, p_max integer, p_window interval
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  insert into private.rate_limits as r (user_id, action, window_start)
  values (p_user, p_action, date_bin(p_window, now(), timestamptz '2000-01-01 00:00:00+00'))
  on conflict (user_id, action, window_start) do update set hits = r.hits + 1
  returning r.hits into n;
  if n > p_max then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function private.hit_rate_limit(uuid, text, integer, interval)
  from public, anon, authenticated;

-- Son bir saatte açılan maç sayısı sınırı (find_match + resign döngüsüyle tablo şişirilmesin).
-- Gerçek bir oyuncu bir saatte 30 maça ulaşamaz.
create or replace function private.match_quota_exceeded(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select count(*) >= 30 from public.matches m
  where (m.player1_id = p_user or m.player2_id = p_user)
    and m.created_at > now() - interval '1 hour'
$$;
revoke all on function private.match_quota_exceeded(uuid) from public, anon, authenticated;

-- -------------------------------------------------------------------------------------
-- 3. HIZ SINIRI TETİKLEYİCİLERİ
-- -------------------------------------------------------------------------------------

-- Özel mesaj: dakikada 20, günde 500.
create or replace function private.messages_rate_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.hit_rate_limit(new.sender_id, 'dm_minute', 20, interval '1 minute');
  perform private.hit_rate_limit(new.sender_id, 'dm_day', 500, interval '1 day');
  return new;
end;
$$;
revoke all on function private.messages_rate_limit() from public, anon, authenticated;

create trigger messages_rate_limit
  before insert on public.messages
  for each row execute function private.messages_rate_limit();

-- Arkadaşlık: istek, yanıt, çıkarma ve engelleme saatte toplam 60 satır değişikliği.
-- Her değişiklik iki Realtime yayını tetiklediği için mesaj kotasını da korur.
create or replace function private.friendships_rate_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  -- Oturumsuz işlemler (zamanlanmış temizlik) ve profil silinirken zincirleme (cascade)
  -- silmeler sınırlanmaz; yalnızca kullanıcının doğrudan tetiklediği değişiklik sayılır.
  if uid is not null and pg_trigger_depth() = 1 then
    perform private.hit_rate_limit(uid, 'friendship', 60, interval '1 hour');
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke all on function private.friendships_rate_limit() from public, anon, authenticated;

create trigger friendships_rate_limit
  before insert or update or delete on public.friendships
  for each row execute function private.friendships_rate_limit();

-- -------------------------------------------------------------------------------------
-- 4. KULLANICI ADI
-- -------------------------------------------------------------------------------------

-- NFKC: tam genişlikli harfler, bağlı harfler ve ayrışık aksanlar tek biçime iner.
create or replace function public.normalize_username(p_name text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(btrim(normalize(coalesce(p_name, ''), NFKC)), '\s+', ' ', 'g')
$$;

-- Ek olarak görünmez, biçim ve yön değiştiren karakterler reddedilir (sıfır genişlikli boşluk,
-- RLO/LRO, Hangul dolgusu, varyasyon seçicileri, etiket karakterleri...). Böylece "Alice" ile
-- "Alice<ZWSP>" ya da ters yazılmış adlar oluşturulamaz.
create or replace function public.is_valid_username(p_name text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    char_length(p_name) between 3 and 16
    and p_name = btrim(p_name)
    and p_name !~ '  '
    and p_name !~ '[\x01-\x1F\x21-\x2C\x2E\x2F\x3A-\x40\x5B-\x5E\x60\x7B-\x7F]'
    and p_name !~ '[\u0080-\u00A0\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFF\U000E0000-\U000E007F]',
    false
  )
$$;

-- Misafir de bir hesabın adını birebir alamaz (taklit): çakışırsa hesaplardaki gibi sonuna
-- rakam eklenir. Misafirler kendi aralarında aynı adı kullanabilir.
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
  while exists (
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

-- Ad değişikliği: misafir için de bir hesabın adı alınamaz.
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
  if not public.is_username_available(name) then
    raise exception 'name_taken' using errcode = 'P0001';
  end if;
  update public.profiles set username = name where id = uid returning * into result;
  return result;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 5. ARKADAŞLIK: engellenen taraf yanıttan engeli anlayamaz
-- -------------------------------------------------------------------------------------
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
    if existing.requester_id = uid then
      raise exception 'user_blocked' using errcode = 'P0001';
    end if;
    -- Engellenen taraf bunu bilmez: normal bir isteğin yanıtı döner ama kayıt yazılmaz.
    return row(gen_random_uuid(), uid, target, 'pending', now())::public.friendships;
  end if;
  if existing.status = 'pending' and existing.addressee_id = uid then
    -- Karşı taraf zaten istek göndermiş: kabul et.
    update public.friendships set status = 'accepted' where id = existing.id returning * into result;
    return result;
  end if;
  return existing;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 6. MAÇ: hız sınırı, süre denetimi, rövanş penceresi, istatistik
-- -------------------------------------------------------------------------------------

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

  if private.match_quota_exceeded(uid) then
    delete from public.matchmaking_queue where user_id = uid;
    raise exception 'rate_limited' using errcode = 'P0001';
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

-- Süresi dolmuş turda atış reddedilir (ağ gecikmesi için 2 sn pay). Zaman aşımını
-- claim_timeout uygular; iki istemci de süre dolunca onu çağırır.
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
  if m.turn_ends_at is not null and m.turn_ends_at + interval '2 seconds' < now() then
    raise exception 'turn_expired' using errcode = 'P0001';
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

-- Tek atış yapılmadan (yerleştirmede) teslim ya da kopmayla biten maç istatistiğe yazılmaz:
-- iki hesapla (ya da hesap + misafir) bedava galibiyet toplanmasın.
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
  if p_reason <> 'allSunk' and not exists (select 1 from public.moves mv where mv.match_id = m.id) then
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

-- Rövanş: iki oyuncu da isteyince yeni maç açılır, ilk atış sırası diğer oyuncuya geçer.
-- İstek yalnızca maç bittikten (ya da ilk istekten) sonraki 5 dakika içinde geçerlidir ve
-- oyunculardan biri başka bir maça geçtiyse maç açılmaz: rakip, günler sonra ya da başka maç
-- oynanırken zorla maç açıp hükmen galibiyet alamaz.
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
  if m.updated_at < now() - interval '5 minutes' then
    raise exception 'rematch_expired' using errcode = 'P0001';
  end if;
  if m.rematch_requested_by = uid then
    -- Tekrar istemek pencereyi uzatmaz.
    return null;
  end if;
  if m.rematch_requested_by is null then
    update public.matches set rematch_requested_by = uid where id = m.id;
    return null;
  end if;
  if exists (
    select 1 from public.matches o
    where o.status <> 'finished'
      and (o.player1_id in (m.player1_id, m.player2_id) or o.player2_id in (m.player1_id, m.player2_id))
  ) then
    raise exception 'player_busy' using errcode = 'P0001';
  end if;
  if private.match_quota_exceeded(uid) then
    raise exception 'rate_limited' using errcode = 'P0001';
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

-- Eski maçlara ek olarak: 90 günden eski özel mesajlar (istemci zaten son 100 mesajı gösterir),
-- eski hız sınırı sayaçları ve 30 gündür maç oynamamış misafirler (anonim kullanıcılar; profil ve
-- kayıtları cascade ile silinir). Silinen maç sayısını döner.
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
  delete from public.messages where created_at < now() - interval '90 days';
  delete from private.rate_limits where window_start < now() - interval '2 days';
  begin
    delete from auth.users u
    where u.is_anonymous
      and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days'
      and not exists (
        select 1 from public.matches m
        where u.id in (m.player1_id, m.player2_id) and m.updated_at > now() - interval '30 days'
      );
  exception when others then
    -- Misafir temizliği olmasa da maç temizliği tamamlanmalı.
    raise warning 'guest cleanup failed: %', sqlerrm;
  end;
  return removed + abandoned;
end;
$$;
