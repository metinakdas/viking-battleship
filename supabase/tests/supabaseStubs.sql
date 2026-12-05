-- Testler için Supabase ortamının küçük bir taklidi (PGlite üzerinde).
-- Gerçek Supabase'de bunların hepsi hazır gelir; bu dosya Supabase'de ÇALIŞTIRILMAZ.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  is_anonymous boolean not null default false,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now()
);

-- Supabase'deki tanımın sadeleştirilmiş hâli: JWT iddiaları request.jwt.claims ayarından okunur.
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create schema realtime;
grant usage on schema realtime to authenticated;
create table realtime.messages (
  id bigint generated always as identity primary key,
  topic text not null,
  extension text not null,
  event text,
  payload jsonb
);
-- Supabase'deki realtime.send imzası; burada yalnızca kaydı yazar (yayın yok).
create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void language sql as $$
  insert into realtime.messages (topic, extension, event, payload) values ($3, 'broadcast', $2, $1)
$$;
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$
  select current_setting('realtime.topic', true)
$$;

create publication supabase_realtime;

grant usage on schema public to anon, authenticated;
