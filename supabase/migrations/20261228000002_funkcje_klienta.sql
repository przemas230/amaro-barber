-- ===== POMOCNICZE =====

create function private.my_staff_id() returns text language sql stable security definer set search_path = '' as
$$ select staff_id from public.staff_accounts where user_id = auth.uid() $$;

create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce((select is_admin from public.staff_accounts where user_id = auth.uid()), false) $$;

create function private.can_manage(p_staff text) returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce(exists (select 1 from public.staff_accounts where user_id = auth.uid() and (is_admin or staff_id = p_staff)), false) $$;

create function private.require_manage(p_staff text) returns void language plpgsql stable set search_path = '' as
$$ begin
  if p_staff is null or not private.can_manage(p_staff) then
    raise exception 'Brak uprawnień. Zaloguj się do panelu.' using errcode = '42501';
  end if;
end $$;

create function private.phone(p text) returns text language plpgsql immutable set search_path = '' as
$$ declare d text := regexp_replace(coalesce(p,''), '\D', '', 'g');
begin
  if length(d) = 11 and left(d,2) = '48' then d := substr(d,3); end if;
  if length(d) <> 9 then raise exception 'Podaj poprawny 9-cyfrowy numer telefonu.'; end if;
  return '+48' || d;
end $$;

create function private.valid_hours(h jsonb) returns boolean language sql immutable set search_path = '' as
$$ select coalesce(jsonb_typeof(h->'open') = 'boolean'
     and h->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     and h->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     and (not (h->>'open')::boolean or h->>'start' < h->>'end'), false) $$;

create function private.day_hours(p_staff text, p_day date, out is_open boolean, out opens time, out closes time)
language plpgsql stable set search_path = '' as
$$ declare s public.staff; h jsonb;
begin
  is_open := false;
  select * into s from public.staff where id = p_staff and active;
  if not found or s.blocked_dates ? p_day::text then return; end if;
  h := s.custom_dates -> p_day::text;
  if h is null then
    if exists (select 1 from public.holidays where day = p_day) then return; end if;
    h := s.schedule -> extract(dow from p_day)::int::text;
  end if;
  is_open := coalesce((h->>'open')::boolean, false);
  opens := (h->>'start')::time; closes := (h->>'end')::time;
end $$;

create function private.booking_json(b public.bookings, p_staff_view boolean) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object(
    'id', b.id, 'staffId', b.staff_id,
    'staffName', (select name from public.staff where id = b.staff_id),
    'serviceName', b.service_name, 'priceFrom', b.price_from, 'priceTo', b.price_to,
    'durationMin', b.duration_min, 'bufferMin', b.buffer_min, 'freqWeeks', b.freq_weeks, 'status', b.status,
    'date', to_char(b.starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'),
    'time', to_char(b.starts_at at time zone 'Europe/Warsaw', 'HH24:MI'))
  || case when p_staff_view then jsonb_build_object(
    'clientName', b.client_name, 'clientPhone', coalesce(b.client_phone,''), 'clientEmail', coalesce(b.client_email,''),
    'note', b.note, 'source', b.source, 'marketing', b.marketing_consent_at is not null)
  else jsonb_build_object('token', b.manage_token) end $$;

create function private.bookings_before() returns trigger language plpgsql set search_path = '' as
$$ begin
  new.ends_at := new.starts_at + make_interval(mins => new.duration_min);
  new.busy_until := new.ends_at + make_interval(mins => new.buffer_min);
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.starts_at is distinct from old.starts_at then new.revision := old.revision + 1; end if;
  return new;
end $$;
create trigger bookings_before before insert or update on public.bookings
  for each row execute function private.bookings_before();

create function private.notify(b public.bookings, p_kind text, p_recipient text) returns void
language sql security definer set search_path = '' as
$$ insert into public.notifications (booking_id, kind, recipient, revision)
   select b.id, p_kind, p_recipient, b.revision
   where p_recipient = 'staff' or b.client_email is not null
   on conflict do nothing $$;

create function private.bookings_after() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if tg_op = 'INSERT' then
    if new.source = 'client' then
      perform private.notify(new, 'received', 'client');
      perform private.notify(new, 'received', 'staff');
    end if;
    return null;
  end if;
  if new.status = 'cancelled' and old.status in ('pending','confirmed') and new.starts_at > now() then
    perform private.notify(new, 'cancelled', case when new.cancelled_by = 'client' then 'staff' else 'client' end);
  elsif new.status = 'confirmed' and old.status = 'pending' then
    perform private.notify(new, 'confirmed', 'client');
  elsif new.status in ('pending','confirmed') and new.starts_at is distinct from old.starts_at then
    perform private.notify(new, 'changed', 'client');
  end if;
  return null;
end $$;
create trigger bookings_after after insert or update on public.bookings
  for each row execute function private.bookings_after();

-- ===== DLA KAŻDEGO =====

create function public.public_data() returns jsonb language sql stable security definer set search_path = '' as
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
  'busy', (select coalesce(jsonb_agg(jsonb_build_object('staffId',staff_id,
      'date',to_char(starts_at at time zone 'Europe/Warsaw','YYYY-MM-DD'),
      'time',to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI'),
      'durationMin',duration_min,'bufferMin',buffer_min)), '[]')
      from public.bookings where status in ('pending','confirmed') and busy_until > now() - interval '1 day')
) $$;

create function public.create_booking(p_token uuid, p_service bigint, p_date date, p_time time, p_extra int,
  p_name text, p_phone text, p_email text, p_note text, p_marketing boolean)
returns jsonb language plpgsql security definer set search_path = '' as
$$ declare
  s public.services; b public.bookings; cfg public.settings; h record;
  v_phone text; v_start timestamptz; v_dur int; v_ip text; v_today date := (now() at time zone 'Europe/Warsaw')::date;
begin
  if p_token is null then raise exception 'Odśwież stronę i spróbuj ponownie.'; end if;
  -- Ponowione wysłanie tego samego formularza nie tworzy drugiej wizyty.
  select * into b from public.bookings where manage_token = p_token;
  if found then return private.booking_json(b, false); end if;

  select * into s from public.services where id = p_service and active;
  if not found then raise exception 'Ta usługa nie jest już dostępna. Odśwież stronę.'; end if;
  if p_extra is null or p_extra not in (0,15,30) or p_date is null or p_time is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 80 then raise exception 'Podaj imię i nazwisko.'; end if;
  if length(coalesce(p_note,'')) > 500 then raise exception 'Uwagi mogą mieć najwyżej 500 znaków.'; end if;
  p_email := nullif(lower(trim(coalesce(p_email,''))), '');
  if p_email is not null and (length(p_email) > 160 or p_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$') then
    raise exception 'Podaj poprawny adres e-mail.'; end if;
  v_phone := private.phone(p_phone);

  select * into cfg from public.settings;
  v_dur := s.duration_min + p_extra;
  v_start := (p_date + p_time) at time zone 'Europe/Warsaw';
  if v_start <= now() then raise exception 'Ta godzina już minęła. Wybierz inną.'; end if;
  if p_date > v_today + cfg.horizon_days then raise exception 'Zapisy są otwarte na % dni do przodu.', cfg.horizon_days; end if;
  h := private.day_hours(s.staff_id, p_date);
  if not h.is_open then raise exception 'W tym dniu salon nie przyjmuje. Wybierz inny dzień.'; end if;
  if extract(second from p_time) <> 0 or extract(minute from p_time)::int % 15 <> 0
     or p_time < h.opens or (p_date + p_time) + make_interval(mins => v_dur + cfg.buffer_min) > p_date + h.closes then
    raise exception 'Ta godzina jest poza grafikiem. Wybierz inną.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_phone, 0));
  if (select count(*) from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) >= 3 then
    raise exception 'Na ten numer są już 3 zaplanowane wizyty. Zadzwoń do salonu, aby dodać kolejną.'; end if;
  v_ip := nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip';
  if v_ip is not null then
    v_ip := md5(v_ip);
    delete from private.rate_events where at < now() - interval '1 day';
    if (select count(*) from private.rate_events where key = v_ip and at > now() - interval '1 hour') >= 10 then
      raise exception 'Za dużo prób w krótkim czasie. Spróbuj za godzinę albo zadzwoń do salonu.'; end if;
    insert into private.rate_events (key) values (v_ip);
  end if;

  insert into public.bookings (manage_token, staff_id, service_id, service_name, price_from, price_to, freq_weeks, starts_at, duration_min,
      buffer_min, ends_at, busy_until, client_name, client_phone, client_email, note, marketing_consent_at)
    values (p_token, s.staff_id, s.id, s.name, s.price_from, s.price_to, s.freq_weeks, v_start, v_dur,
      cfg.buffer_min, v_start, v_start, trim(p_name), v_phone, p_email, trim(coalesce(p_note,'')), case when p_marketing then now() end)
    returning * into b;
  return private.booking_json(b, false);
exception when exclusion_violation then
  raise exception 'Ten termin właśnie ktoś zajął. Wybierz inną godzinę.';
end $$;

create function public.my_bookings(p_tokens uuid[]) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(private.booking_json(b, false)), '[]') from public.bookings b
   where manage_token = any(p_tokens[1:100]) and status <> 'cancelled' $$;

create function public.cancel_my_booking(p_token uuid) returns void language plpgsql security definer set search_path = '' as
$$ begin
  update public.bookings set status = 'cancelled', cancelled_by = 'client'
    where manage_token = p_token and status in ('pending','confirmed') and starts_at > now();
  if not found then raise exception 'Tej wizyty nie można już odwołać online. Zadzwoń do salonu.'; end if;
end $$;

