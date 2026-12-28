-- Budzi wysyłkę powiadomień na telefon: od razu po nowej sprawie, a co minutę dla ponowień i końca ciszy.
-- Klucz poniżej jest publiczny (rola anon), tak samo jak w migracji 6.
create function private.obudz_push() returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform net.http_post(
    url := 'https://iiyqnonogdvhrkujvogx.supabase.co/functions/v1/wyslij-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlpeXFub25vZ2R2aHJrdWp2b2d4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0MDcxNTAsImV4cCI6MjExMzk4MzE1MH0.m5YTk-gGRhVZnI6TBVx_qNtf6Dg7eBdoh9Il8uqbMoY'),'),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end $$;

create function private.push_outbox_after() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if private.push_czeka() then perform private.obudz_push(); end if;
  return null;
exception when others then
  -- Zadanie co minutę i tak wyśle wiadomość.
  raise warning 'Powiadomienie na telefon: %', sqlerrm;
  return null;
end $$;
create trigger push_outbox_after after insert on public.push_outbox for each statement execute function private.push_outbox_after();
revoke execute on function private.obudz_push(), private.push_outbox_after() from public, anon, authenticated;

select cron.schedule('wyslij-push', '* * * * *', $$ select private.obudz_push() where private.push_czeka() $$);
