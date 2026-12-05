-- =====================================================================================
-- Sosyal giriş (Google, X, GitHub) ve hızlı oyun avatarları
-- =====================================================================================
-- 1) OAuth kullanıcılarında istemci 'username' göndermez; sağlayıcının bilgilerinden
--    (GitHub: user_name / preferred_username, X: user_name / name, Google: name / full_name)
--    geçerli bir kaptan adı türetilir. Hiçbiri kullanılamazsa 'Kaptan'. Hesap adları
--    eskisi gibi benzersizdir (sonuna rakam eklenir). OAuth kullanıcıları misafir değildir.
-- 2) Avatar gelmezse ya da biçimi bozuksa (OAuth'ta hep) piksel denizci setinden rastgele biri
--    atanır. Eski run avatarları ('algiz:red') geçerli kalır; istemci onları da çizer.
-- Sağlayıcının fotoğraf adresi (avatar_url, picture) hiçbir zaman kullanılmaz.

-- İstemcideki AVATAR_FIGURES × AVATAR_COLORS (src/services/auth/identity.ts) ile aynı küme.
create or replace function private.random_avatar()
returns text language sql volatile set search_path = '' as $$
  select (array['captain', 'admiral', 'pirate', 'sailor', 'lookout', 'cook', 'mermaid',
                'kraken', 'parrot', 'skeleton', 'navigator', 'gunner'])[1 + floor(random() * 12)::int]
      || ':'
      || (array['red', 'gold', 'blue', 'green', 'iron', 'cream'])[1 + floor(random() * 6)::int]
$$;
revoke all on function private.random_avatar() from public, anon, authenticated;

-- Sağlayıcıdan gelen adı kullanıcı adı kurallarına uydurur (is_valid_username ile aynı küme):
-- NFKC; izin verilmeyen noktalama, görünmez ve yön değiştiren karakterler ile emoji/semboller
-- atılır; boşluklar teke iner; en çok 16 karakter. Sonuç yine is_valid_username ile denetlenir.
create or replace function private.clean_username(p_raw text)
returns text language sql immutable set search_path = '' as $$
  select btrim(left(btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        normalize(coalesce(p_raw, ''), NFKC),
        '[\x01-\x1F\x21-\x2C\x2E\x2F\x3A-\x40\x5B-\x5E\x60\x7B-\x7F\u0080- ­͏؜ᅟᅠ឴឵᠋-᠏ -‏ -  -⁯⠀　ㅤ︀-️﻿ﾠ￰-￿\U000E0000-\U000E007F]',
        '', 'g'),
      '[←-⯿〰〽\U0001F000-\U0001FAFF]', '', 'g'),
    '\s+', ' ', 'g')), 16))
$$;
revoke all on function private.clean_username(text) from public, anon, authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  guest boolean := coalesce(new.is_anonymous, false);
  base text := public.normalize_username(meta ->> 'username');
  avatar text := coalesce(meta ->> 'avatar', '');
  option text;
  candidate text;
  attempt integer := 0;
begin
  -- Kayıt ve hızlı oyun 'username' gönderir; sosyal girişte sağlayıcı alanları sırayla denenir
  -- (önce takma ad, sonra görünen ad).
  if not public.is_valid_username(base) then
    base := null;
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
  end if;
  if base is null then
    base := 'Kaptan';
  end if;
  if avatar !~ '^[a-z]+:[a-z]+$' then
    avatar := private.random_avatar();
  end if;
  -- Misafir de bir hesabın adını birebir alamaz: çakışırsa sonuna rakam eklenir.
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
