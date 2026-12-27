-- Kalendarz Google: wizyty trafiają do kalendarza fryzjera, a jego inne zajęcia blokują zapisy online.
-- Podłączenie: insert into staff_calendars (staff_id, calendar_id) values ('arek', 'adres@gmail.com');

create table public.staff_calendars (
  staff_id text primary key references public.staff(id) on delete cascade,
  calendar_id text not null check (length(calendar_id) between 3 and 200),
  tried_at timestamptz,
  synced_at timestamptz,
  last_error text
);

-- Same godziny, bez tytułów i opisów.
create table public.external_busy (
  staff_id text not null references public.staff_calendars(staff_id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (ends_at > starts_at)
);
create index external_busy_staff on public.external_busy using gist (staff_id extensions.gist_text_ops, tstzrange(starts_at, ends_at));

-- Która wersja wizyty jest już w którym kalendarzu.
create table public.calendar_sync (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  calendar_id text not null,
  version timestamptz,
  attempts int not null default 0,
  tried_at timestamptz not null default now(),
  last_error text
);

alter table public.staff_calendars enable row level security;
alter table public.external_busy enable row level security;
alter table public.calendar_sync enable row level security;
revoke all on public.staff_calendars, public.external_busy, public.calendar_sync from anon, authenticated;

-- Zajęcia rozbite na dni salonu, bo strona liczy wolne godziny dzień po dniu.
create function private.external_busy_days() returns table (z jsonb) language sql stable set search_path = '' as
$$ select jsonb_build_object('staffId', staff_id, 'date', to_char(d, 'YYYY-MM-DD'), 'time', to_char(od, 'HH24:MI'),
     'durationMin', ceil(extract(epoch from (least(koniec, d + interval '1 day') - od)) / 60)::int, 'bufferMin', 0)
   from (select e.staff_id, d, e.ends_at at time zone 'Europe/Warsaw' koniec, date_trunc('minute', greatest(e.starts_at at time zone 'Europe/Warsaw', d)) od
     from public.external_busy e,
       generate_series(date_trunc('day', e.starts_at at time zone 'Europe/Warsaw'), e.ends_at at time zone 'Europe/Warsaw', interval '1 day') d
     where e.ends_at > now()) x
   where koniec > od $$;

create or replace function public.public_data() returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object(
  'staff', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'role',role,'phone',phone,'bio',bio,'photo',photo,
      'theme',theme,'accent',accent,'schedule',schedule,'customDates',custom_dates,'blockedDates',blocked_dates) order by sort, name), '[]')
      from public.staff where active),
  'services', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'category',category,'specialistId',staff_id,'name',name,'desc',description,
      'durationMin',duration_min,'freqWeeks',freq_weeks,'priceFrom',price_from,'priceTo',price_to) order by id), '[]')
      from public.services where active),
  'settings', (select jsonb_build_object('bufferMin',buffer_min,'horizonDays',horizon_days) from public.settings),
  'holidays', (select coalesce(jsonb_agg(day::text), '[]') from public.holidays where day >= current_date - 31),
  'gallery', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'before',before_url,'after',after_url,'label',label) order by created_at desc, id desc), '[]') from public.gallery),
  -- Zajęte godziny bez żadnych danych klientów.
  'busy', (select coalesce(jsonb_agg(z), '[]') from (
      select jsonb_build_object('staffId',staff_id,
        'date',to_char(starts_at at time zone 'Europe/Warsaw','YYYY-MM-DD'),
        'time',to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI'),
        'durationMin',duration_min,'bufferMin',buffer_min) z
        from public.bookings where status in ('pending','confirmed') and busy_until > now() - interval '1 day'
      union all
      select z from private.external_busy_days()) wszystkie)
) $$;

-- Klient nie zapisze się na godzinę zajętą w kalendarzu. Fryzjer może to zrobić świadomie.
create function private.check_external_busy() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if exists (select 1 from public.external_busy where staff_id = new.staff_id
      and tstzrange(starts_at, ends_at) && tstzrange(new.starts_at, new.starts_at + make_interval(mins => new.duration_min + new.buffer_min))) then
    raise exception 'Ten termin jest już zajęty. Wybierz inną godzinę.';
  end if;
  return new;
end $$;
create trigger bookings_external_busy before insert on public.bookings
  for each row when (new.source = 'client') execute function private.check_external_busy();

-- ===== TYLKO SERWER =====

create function private.calendar_todo() returns table (booking_id uuid, calendar_id text) language sql stable set search_path = '' as
$$ select b.id, c.calendar_id
   from public.bookings b join public.staff_calendars c on c.staff_id = b.staff_id
   left join public.calendar_sync s on s.booking_id = b.id
   where b.ends_at > now() - interval '1 day'
     and (s.booking_id is null or s.calendar_id <> c.calendar_id or s.version is distinct from b.updated_at)
     and (b.status <> 'cancelled' or s.booking_id is not null)
     and (s.booking_id is null or s.last_error is null or s.tried_at < now() - make_interval(mins => least(s.attempts * s.attempts, 60))) $$;

create function public.calendar_jobs(p_limit int default 20) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(j), '[]') from (
     select jsonb_build_object('bookingId', b.id, 'calendarId', t.calendar_id, 'status', b.status, 'serviceName', b.service_name,
       'clientName', b.client_name, 'startsAt', b.starts_at, 'endsAt', b.ends_at, 'version', b.updated_at) j
     from private.calendar_todo() t join public.bookings b on b.id = t.booking_id order by b.starts_at limit p_limit) x $$;

create function public.calendar_job_done(p_booking uuid, p_calendar text, p_version timestamptz, p_error text) returns void
language sql security definer set search_path = '' as
$$ insert into public.calendar_sync as s (booking_id, calendar_id, version, attempts, last_error)
     values (p_booking, p_calendar, case when p_error is null then p_version end, case when p_error is null then 0 else 1 end, left(p_error, 300))
   on conflict (booking_id) do update set calendar_id = excluded.calendar_id, version = excluded.version, tried_at = now(),
     attempts = case when p_error is null then 0 else s.attempts + 1 end, last_error = excluded.last_error $$;

create function public.calendars_due() returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(jsonb_build_object('staffId', c.staff_id, 'calendarId', c.calendar_id, 'from', now(),
     'to', now() + make_interval(days => s.horizon_days + 2))), '[]')
   from public.staff_calendars c, public.settings s where c.tried_at is null or c.tried_at < now() - interval '5 minutes' $$;

create function public.calendar_save_busy(p_staff text, p_calendar text, p_busy jsonb, p_error text) returns void
language plpgsql security definer set search_path = '' as
$$ begin
  update public.staff_calendars set tried_at = now(), last_error = left(p_error, 300), synced_at = case when p_error is null then now() else synced_at end
    where staff_id = p_staff and calendar_id = p_calendar;
  -- Przy błędzie zostają ostatnio pobrane godziny.
  if not found or p_error is not null or p_busy is null then return; end if;
  delete from public.external_busy where staff_id = p_staff;
  insert into public.external_busy (staff_id, starts_at, ends_at)
    select p_staff, (x->>'start')::timestamptz, (x->>'end')::timestamptz from jsonb_array_elements(p_busy) x;
end $$;

-- Zmiana kalendarza kasuje godziny z poprzedniego.
create function private.calendar_changed() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  delete from public.external_busy where staff_id = new.staff_id;
  new.tried_at := null; new.synced_at := null;
  return new;
end $$;
create trigger staff_calendars_changed before update of calendar_id on public.staff_calendars
  for each row when (new.calendar_id <> old.calendar_id) execute function private.calendar_changed();

revoke execute on function public.calendar_jobs(int), public.calendar_job_done(uuid,text,timestamptz,text), public.calendars_due(),
  public.calendar_save_busy(text,text,jsonb,text), private.external_busy_days(), private.check_external_busy(), private.calendar_todo(),
  private.calendar_changed() from public, anon, authenticated;
grant execute on function public.calendar_jobs(int), public.calendar_job_done(uuid,text,timestamptz,text), public.calendars_due(),
  public.calendar_save_busy(text,text,jsonb,text) to service_role;
