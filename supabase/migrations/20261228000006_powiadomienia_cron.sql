-- Klucz poniżej jest publiczny (rola anon) i tylko budzi funkcję.
-- Co minutę uruchamia wysyłkę e-maili, ale tylko gdy coś może być do wysłania.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('wyslij-powiadomienia', '* * * * *', $$
  select net.http_post(
    url := 'https://iiyqnonogdvhrkujvogx.supabase.co/functions/v1/wyslij-powiadomienia',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlpeXFub25vZ2R2aHJrdWp2b2d4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0MDcxNTAsImV4cCI6MjExMzk4MzE1MH0.m5YTk-gGRhVZnI6TBVx_qNtf6Dg7eBdoh9Il8uqbMoY'),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  where exists (select 1 from public.notifications where status in ('queued','sending'))
     or exists (select 1 from public.bookings b where b.status = 'confirmed' and b.client_email is not null
       and b.starts_at between now() + interval '2 hours' and now() + interval '24 hours'
       and not exists (select 1 from public.notifications n where n.booking_id = b.id and n.kind = 'reminder' and n.revision = b.revision))
$$);
-- Dziennik zadań rośnie co minutę, więc czyścimy go raz dziennie.
select cron.schedule('sprzatanie-dziennika', '17 3 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);
