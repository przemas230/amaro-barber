-- Wizyta z zaznaczonym „Długie” (+15 min) zapisuje cenę dla długich włosów, a nie całe widełki.
-- Cena pochodzi z opisu usługi, na przykład „Krótkie: 120 zł | Długie: 140 zł”. Gdy opis jej nie podaje
-- albo nie pasuje do ceny w cenniku, zostają widełki. Ta sama zasada jest na stronie (cenaDlugich w baza.js).
create function private.long_hair_price_from(s public.services) returns numeric language plpgsql immutable set search_path = '' as
$$ declare
  m text[] := regexp_match(s.description, '[Dd]ługie\s*:\s*([0-9]+(?:[.,][0-9]+)?)(?:\s*[-–]\s*([0-9]+(?:[.,][0-9]+)?))?\s*zł');
  v_from numeric := replace(m[1], ',', '.')::numeric;
  v_to numeric := replace(coalesce(m[2], m[1]), ',', '.')::numeric;
begin
  return case when v_from >= s.price_from and v_to = s.price_to then v_from else s.price_from end;
end $$;
revoke execute on function private.long_hair_price_from(public.services) from public, anon, authenticated;

-- Jedyna zmiana wobec migracji 2 to cena przy zapisie wizyty.
create or replace function public.create_booking(p_token uuid, p_service bigint, p_date date, p_time time, p_extra int,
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
    values (p_token, s.staff_id, s.id, s.name,
      case when p_extra = 15 then private.long_hair_price_from(s) else s.price_from end, s.price_to, s.freq_weeks, v_start, v_dur,
      cfg.buffer_min, v_start, v_start, trim(p_name), v_phone, p_email, trim(coalesce(p_note,'')), case when p_marketing then now() end)
    returning * into b;
  return private.booking_json(b, false);
exception when exclusion_violation then
  raise exception 'Ten termin właśnie ktoś zajął. Wybierz inną godzinę.';
end $$;
