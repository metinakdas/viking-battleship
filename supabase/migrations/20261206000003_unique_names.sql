-- =====================================================================================
-- Benzersiz kaptan adları: oyunda aynı adla iki kişi olamaz (hesaplar VE misafirler)
-- =====================================================================================
-- Kural (büyük/küçük harf duyarsız, normalize_username sonrası):
--   * Bir ad aynı anda yalnızca bir profilde olabilir: tüm profillerde lower(username) benzersiz.
--   * Etkin olmayan (bayat) misafirin adı devralınabilir: 24 saattir giriş yapmamış VE son 24
--     saatte maçı/sıra kaydı olmayan misafir. Devralınca o misafir aynı işlemde ad+rakam olur.
--     Bir hesabın ya da etkin misafirin adı hiçbir zaman devralınmaz.
--   * Kullanıcının yazdığı ad (hızlı oyun, e-posta kaydı, ad değiştirme, misafiri yükseltme)
--     hiçbir zaman sessizce değiştirilmez: alınmışsa 'name_taken' hatası döner. Yalnızca sosyal
--     girişte (ad sağlayıcıdan türetilir) alınmış ada rakam eklenir.
--   * Eşzamanlı iki istek aynı adı alamaz: ad başına işlem kilidi + benzersiz indeks (son söz).
--   * Çıkış yapan misafir (anonim kimliğe bir daha girilemez) adını bırakır: release_guest_name.
--
-- Bu dosya tekrar çalıştırılabilir (create or replace / if exists): önce eski çift adları
-- düzeltir (hesap ya da en eski profil adını korur, diğerlerine rakam eklenir), sonra indeksi kurar.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. YARDIMCILAR (private: API'ye açık değil; yalnızca security definer fonksiyonlardan)
-- -------------------------------------------------------------------------------------

-- Etkin olmayan misafir mi? (24 saattir giriş yok ve son 24 saatte maç ya da sıra kaydı yok.)
create or replace function private.is_stale_guest(p_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = p_id
      and p.is_guest
      and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '24 hours'
      and not exists (
        select 1 from public.matches m
        where p.id in (m.player1_id, m.player2_id) and m.updated_at > now() - interval '24 hours'
      )
      and not exists (
        select 1 from public.matchmaking_queue q
        where q.user_id = p.id and q.joined_at > now() - interval '24 hours'
      )
  )
$$;
revoke all on function private.is_stale_guest(uuid) from public, anon, authenticated;

-- Ad p_self için alınabilir mi? (Kimsede değil, kendisinde ya da bayat bir misafirde.)
create or replace function private.username_free(p_name text, p_self uuid)
returns boolean language sql stable set search_path = '' as $$
  select not exists (
    select 1 from public.profiles p
    where lower(p.username) = lower(p_name)
      and p.id is distinct from p_self
      and not private.is_stale_guest(p.id)
  )
$$;
revoke all on function private.username_free(text, uuid) from public, anon, authenticated;

-- Hiçbir profilde olmayan bir ad: p_base boştaysa kendisi, değilse ilk 11 harf + 5 rakam.
create or replace function private.free_username(p_base text)
returns text language plpgsql volatile set search_path = '' as $$
declare
  candidate text := p_base;
  attempt integer := 0;
begin
  while exists (select 1 from public.profiles p where lower(p.username) = lower(candidate)) loop
    attempt := attempt + 1;
    if attempt > 50 then
      raise exception 'name_taken' using errcode = 'P0001';
    end if;
    candidate := left(p_base, 11) || floor(random() * 90000 + 10000)::int::text;
  end loop;
  return candidate;
end;
$$;
revoke all on function private.free_username(text) from public, anon, authenticated;

-- p_name adını p_uid için ayırır (adı yazan çağıran sonra profiline yazar). Ad bir hesapta ya
-- da etkin misafirdeyse 'name_taken'. Bayat misafirdeyse o misafir ad+rakam olur. Aynı ada
-- gelen eşzamanlı istekler ad başına işlem kilidinde sıraya girer.
create or replace function private.claim_username(p_name text, p_uid uuid)
returns void language plpgsql volatile set search_path = '' as $$
declare
  holder record;
begin
  perform pg_advisory_xact_lock(hashtext('username:' || lower(p_name)));
  for holder in
    select p.id, p.username from public.profiles p
    where lower(p.username) = lower(p_name) and p.id is distinct from p_uid
    for update
  loop
    if not private.is_stale_guest(holder.id) then
      raise exception 'name_taken' using errcode = 'P0001';
    end if;
    update public.profiles set username = private.free_username(holder.username)
    where id = holder.id;
  end loop;
end;
$$;
revoke all on function private.claim_username(text, uuid) from public, anon, authenticated;

-- -------------------------------------------------------------------------------------
-- 2. ESKİ ÇİFT ADLARI DÜZELT, SONRA TÜM PROFİLLERDE BENZERSİZ İNDEKS
-- Misafirler eskiden aynı adı paylaşabiliyordu. Her ad grubunda hesap (yoksa en eski profil)
-- adını korur; diğerlerinin sonuna rakam eklenir.
-- -------------------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select d.id, d.username from (
      select p.id, p.username,
             row_number() over (
               partition by lower(p.username) order by p.is_guest, p.created_at, p.id
             ) as rn
      from public.profiles p
    ) d
    where d.rn > 1
  loop
    update public.profiles set username = private.free_username(r.username) where id = r.id;
  end loop;
end;
$$;

drop index if exists public.profiles_username_unique;
create unique index profiles_username_unique on public.profiles (lower(username));

-- -------------------------------------------------------------------------------------
-- 3. AD DENETİMİ VE YENİ KULLANICI
-- -------------------------------------------------------------------------------------

-- Hızlı oyun ve kayıt formu: ad şu an alınabilir mi? Yalnızca evet/hayır döner (anon da
-- çağırabilir). Misafirler de sayılır; çağıranın kendi profili ve bayat misafirler sayılmaz.
create or replace function public.is_username_available(p_username text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_valid_username(public.normalize_username(p_username))
    and private.username_free(public.normalize_username(p_username), auth.uid())
$$;

-- auth.users'a eklenen her kullanıcı (kayıt, anonim misafir, sosyal giriş) için profil açar.
-- Yazılan ad ('username') alınmışsa kayıt 'name_taken' ile reddedilir (kullanıcı oluşmaz);
-- sosyal girişte sağlayıcıdan türetilen ad alınmışsa sonuna rakam eklenir.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  guest boolean := coalesce(new.is_anonymous, false);
  typed text := public.normalize_username(meta ->> 'username');
  avatar text := coalesce(meta ->> 'avatar', '');
  base text;
  option text;
begin
  if avatar !~ '^[a-z]+:[a-z]+$' then
    avatar := private.random_avatar();
  end if;
  if public.is_valid_username(typed) then
    -- Hızlı oyun ve kayıt: kullanıcının yazdığı ad aynen kullanılır ya da kayıt reddedilir.
    perform private.claim_username(typed, new.id);
    base := typed;
  else
    -- Sosyal giriş: sağlayıcı alanları sırayla (önce takma ad, sonra görünen ad).
    foreach option in array array[
      meta ->> 'user_name',
      meta ->> 'preferred_username',
      meta ->> 'nickname',
      meta ->> 'name',
      meta ->> 'full_name'
    ] loop
      option := private.clean_username(option);
      if public.is_valid_username(option) then
        base := option;
        exit;
      end if;
    end loop;
    base := coalesce(base, 'Kaptan');
    begin
      perform private.claim_username(base, new.id);
    exception when sqlstate 'P0001' then
      base := private.free_username(base);
    end;
  end if;
  begin
    insert into public.profiles (id, username, avatar_url, is_guest)
    values (new.id, base, avatar, guest);
  exception when unique_violation then
    raise exception 'name_taken' using errcode = 'P0001';
  end;
  return new;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 4. AD DEĞİŞTİRME, MİSAFİRİ YÜKSELTME, ÇIKIŞTA AD BIRAKMA
-- -------------------------------------------------------------------------------------

-- Misafir, e-posta ve şifre bağladıktan sonra çağırır: profil hesaba dönüşür (kimlik korunur).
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
  perform private.claim_username(name, uid);
  begin
    update public.profiles set username = name, is_guest = false where id = uid
    returning * into result;
  exception when unique_violation then
    raise exception 'name_taken' using errcode = 'P0001';
  end;
  return result;
end;
$$;

-- Ad değişikliği (hesap ya da misafir): aynı kurallar.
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
  perform private.claim_username(name, uid);
  begin
    update public.profiles set username = name where id = uid returning * into result;
  exception when unique_violation then
    raise exception 'name_taken' using errcode = 'P0001';
  end;
  return result;
end;
$$;

-- Misafir çıkış yapınca anonim kimliğine bir daha giremez: adı bırakılır (ad+rakam olur) ki
-- aynı kişi (ya da başkası) adı hemen yeniden alabilsin. Hesaplarda bir şey yapmaz.
create or replace function public.release_guest_name()
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_user();
  current_name text;
begin
  if not public.is_guest_session() then
    return;
  end if;
  select p.username into current_name from public.profiles p
  where p.id = uid and p.is_guest
  for update;
  if current_name is null then
    return;
  end if;
  update public.profiles set username = private.free_username(current_name) where id = uid;
end;
$$;
revoke all on function public.release_guest_name() from public, anon;
grant execute on function public.release_guest_name() to authenticated;
