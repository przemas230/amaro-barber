-- Co minutę uruchamia wysyłkę SMS-ów, ale tylko gdy są włączone i coś może być do wysłania.
-- Klucz poniżej jest publiczny (rola anon) i tylko budzi funkcję.
select cron.schedule('wyslij-sms', '* * * * *', $$
  select net.http_post(
    url := 'https://iiyqnonogdvhrkujvogx.supabase.co/functions/v1/wyslij-sms',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlpeXFub25vZ2R2aHJrdWp2b2d4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0MDcxNTAsImV4cCI6MjExMzk4MzE1MH0.m5YTk-gGRhVZnI6TBVx_qNtf6Dg7eBdoh9Il8uqbMoY'),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  where (select sms_enabled from public.settings) and (
    exists (select 1 from public.notifications where channel = 'sms' and status in ('queued','sending'))
    or (private.reminder_hours() and exists (select 1 from public.bookings b
      where b.status = 'confirmed' and b.client_phone is not null and b.created_at < now() - interval '3 hours'
        and b.starts_at between now() + interval '2 hours' and now() + interval '24 hours'
        and not exists (select 1 from public.notifications n
          where n.booking_id = b.id and n.kind = 'reminder' and n.channel = 'sms' and n.revision = b.revision))))
$$);
