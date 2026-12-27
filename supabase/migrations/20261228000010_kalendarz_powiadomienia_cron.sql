-- Co minutę uruchamia synchronizację, ale tylko gdy jest podłączony kalendarz i jest coś do zrobienia.
-- Klucz poniżej jest publiczny (rola anon) i tylko budzi funkcję.
select cron.schedule('synchronizuj-kalendarz', '* * * * *', $$
  select net.http_post(
    url := 'https://iiyqnonogdvhrkujvogx.supabase.co/functions/v1/synchronizuj-kalendarz',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlpeXFub25vZ2R2aHJrdWp2b2d4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0MDcxNTAsImV4cCI6MjExMzk4MzE1MH0.m5YTk-gGRhVZnI6TBVx_qNtf6Dg7eBdoh9Il8uqbMoY'),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  where exists (select 1 from public.staff_calendars where tried_at is null or tried_at < now() - interval '5 minutes')
     or exists (select 1 from private.calendar_todo())
$$);
