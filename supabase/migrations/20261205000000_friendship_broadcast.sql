-- Arkadaşlık değişikliklerini iki tarafın 'user:<id>' kanalına Broadcast olarak bildirir.
--
-- Neden: Postgres Changes, RLS'li tablolarda DELETE olaylarının eski satırında yalnızca birincil
-- anahtarı taşır; requester_id / addressee_id süzgeçli DELETE aboneliği hiç tetiklenmez.
-- Arkadaşlıktan çıkarma, isteği reddetme/geri alma ve engelleme satır sildiği için karşı
-- tarafın listesi sayfa yenilenene kadar eski kalıyordu.
--
-- Bildirim yalnızca "listeni tazele" der (boş yük); asıl veri yine RLS'li sorguyla okunur,
-- bu yüzden engel kaydı engellenen tarafa görünmez.

create or replace function public.notify_friendship_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.friendships;
begin
  if tg_op = 'DELETE' then
    r := old;
  else
    r := new;
  end if;
  begin
    perform realtime.send(
      payload => '{}'::jsonb, event => 'friendship',
      topic => 'user:' || r.requester_id::text, private => true);
    perform realtime.send(
      payload => '{}'::jsonb, event => 'friendship',
      topic => 'user:' || r.addressee_id::text, private => true);
  exception when others then
    -- Bildirim gitmese de arkadaşlık işlemi tamamlanmalı.
    raise warning 'friendship broadcast failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.notify_friendship_change() from public, anon, authenticated;

drop trigger if exists friendships_notify on public.friendships;
create trigger friendships_notify
  after insert or update or delete on public.friendships
  for each row execute function public.notify_friendship_change();

-- İstemci artık arkadaşlık için Postgres Changes dinlemiyor.
alter publication supabase_realtime drop table public.friendships;
