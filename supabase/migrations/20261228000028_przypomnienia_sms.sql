-- Przypomnienia o wizycie, które fryzjer wysyła SMS-em ze swojego telefonu.
-- Baza pamięta, przy której wizycie przypomnienie już wyszło, żeby nie wysłać go drugi raz z innego telefonu.
-- Zmiana godziny podnosi numer wersji wizyty, więc po przełożeniu trzeba przypomnieć jeszcze raz.

create table public.visit_reminders (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  revision int not null,
  sent_at timestamptz not null default now()
);
alter table public.visit_reminders enable row level security;
revoke all on public.visit_reminders from anon, authenticated;

-- p_sent = false cofa oznaczenie, gdy SMS jednak nie wyszedł.
create function public.staff_mark_visit_reminded(p_id uuid, p_sent boolean) returns void language plpgsql security definer set search_path = '' as
$$ declare b public.bookings;
begin
  select * into b from public.bookings where id = p_id;
  perform private.require_profile(b.staff_id);
  if p_sent is not true then delete from public.visit_reminders where booking_id = p_id; return; end if;
  if b.kind <> 'visit' or b.status <> 'confirmed' or b.starts_at <= now() or b.client_phone is null then
    raise exception 'O tej wizycie nie można już przypomnieć. Odśwież panel.'; end if;
  insert into public.visit_reminders (booking_id, revision) values (b.id, b.revision)
    on conflict (booking_id) do update set revision = excluded.revision, sent_at = now();
end $$;

create or replace function private.booking_json(b public.bookings, p_staff_view boolean) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object(
    'id', b.id, 'staffId', b.staff_id, 'serviceId', b.service_id,
    'staffName', (select name from public.staff where id = b.staff_id),
    'serviceName', b.service_name, 'priceFrom', b.price_from, 'priceTo', b.price_to,
    'durationMin', b.duration_min, 'bufferMin', b.buffer_min, 'freqWeeks', b.freq_weeks, 'status', b.status,
    'date', to_char(b.starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'),
    'time', to_char(b.starts_at at time zone 'Europe/Warsaw', 'HH24:MI'))
  || case when p_staff_view then jsonb_build_object(
    'clientName', b.client_name, 'clientPhone', coalesce(b.client_phone,''), 'clientEmail', coalesce(b.client_email,''),
    'note', b.note, 'source', b.source, 'kind', b.kind, 'marketing', b.marketing_consent_at is not null,
    'smsReminder', (select to_char(r.sent_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD') from public.visit_reminders r
       where r.booking_id = b.id and r.revision = b.revision))
  else jsonb_build_object('token', b.manage_token) end $$;

revoke execute on function public.staff_mark_visit_reminded(uuid,boolean) from public, anon;
grant execute on function public.staff_mark_visit_reminded(uuid,boolean) to authenticated;
