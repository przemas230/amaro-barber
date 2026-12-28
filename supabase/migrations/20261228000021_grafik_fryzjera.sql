-- Pełny grafik fryzjera: dodawanie, edycja i przekładanie wizyt oraz przerwy w ciągu dnia.
-- Starsze funkcje staff_add_booking i staff_update_booking zostają, bo korzysta z nich opublikowana strona.

alter table public.bookings add column kind text not null default 'visit' check (kind in ('visit','break'));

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
    'note', b.note, 'source', b.source, 'kind', b.kind, 'marketing', b.marketing_consent_at is not null)
  else jsonb_build_object('token', b.manage_token) end $$;

-- Dodaje wizytę (p_id puste) albo zapisuje zmiany w istniejącej.
-- Przerwa między wizytami skraca się, gdy fryzjer świadomie ustawia je jedna po drugiej.
create function public.staff_save_visit(p_id uuid, p_service bigint, p_date date, p_time time, p_duration int,
  p_price_from numeric, p_price_to numeric, p_name text, p_phone text, p_email text, p_note text)
returns uuid language plpgsql security definer set search_path = '' as
$$ declare
  b public.bookings; s public.services; v_staff text; v_buf int; v_phone text; v_next timestamptz;
  v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw';
begin
  if p_id is not null then
    select * into b from public.bookings where id = p_id for update;
    perform private.require_manage(b.staff_id);
    if b.kind <> 'visit' or b.status not in ('pending','confirmed') then raise exception 'Tej wizyty nie można już zmienić. Odśwież panel.'; end if;
  end if;
  -- Usługa wycofana z cennika zostaje przy wizycie, dopóki fryzjer nie wybierze innej.
  select * into s from public.services where id = p_service and (active or id = b.service_id);
  if not found then raise exception 'Wybierz usługę.'; end if;
  v_staff := s.staff_id;
  perform private.require_manage(v_staff);
  if v_start is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  if p_date not between current_date - 366 and current_date + 731 then raise exception 'Sprawdź datę wizyty.'; end if;
  if p_duration is null or p_duration not between 5 and 720 then raise exception 'Wybierz czas trwania.'; end if;
  if (p_date + p_time) + make_interval(mins => p_duration) > p_date + 1 then raise exception 'Wizyta musi skończyć się tego samego dnia.'; end if;
  if p_price_from is null or p_price_from < 0 or coalesce(p_price_to, p_price_from) < p_price_from then raise exception 'Sprawdź cenę wizyty.'; end if;
  if length(trim(coalesce(p_name,''))) > 80 then raise exception 'Imię i nazwisko może mieć najwyżej 80 znaków.'; end if;
  if length(coalesce(p_note,'')) > 500 then raise exception 'Uwagi mogą mieć najwyżej 500 znaków.'; end if;
  v_phone := case when coalesce(trim(p_phone),'') <> '' then private.phone(p_phone) end;
  p_email := nullif(lower(trim(coalesce(p_email,''))), '');
  if p_email is not null and (length(p_email) > 160 or p_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$') then
    raise exception 'Podaj poprawny adres e-mail.'; end if;

  select buffer_min into v_buf from public.settings;
  select min(starts_at) into v_next from public.bookings where staff_id = v_staff and status in ('pending','confirmed')
    and starts_at >= v_start + make_interval(mins => p_duration) and id is distinct from p_id;
  v_buf := least(v_buf, coalesce(extract(epoch from v_next - v_start)::int / 60 - p_duration, v_buf));
  update public.bookings set buffer_min = extract(epoch from v_start - ends_at)::int / 60
    where staff_id = v_staff and status in ('pending','confirmed') and ends_at <= v_start and busy_until > v_start and id is distinct from p_id;

  if p_id is null then
    insert into public.bookings (staff_id, service_id, service_name, price_from, price_to, freq_weeks, starts_at, duration_min, buffer_min,
        ends_at, busy_until, status, source, client_name, client_phone, client_email, note)
      values (v_staff, s.id, s.name, p_price_from, coalesce(p_price_to, p_price_from), s.freq_weeks, v_start, p_duration, v_buf, v_start, v_start,
        'confirmed', 'staff', coalesce(nullif(trim(p_name),''), 'Klient bez nazwiska'), v_phone, p_email, trim(coalesce(p_note,'')))
      returning * into b;
  else
    update public.bookings set staff_id = v_staff, service_id = s.id,
        service_name = case when s.id = b.service_id then b.service_name else s.name end,
        freq_weeks = case when s.id = b.service_id then b.freq_weeks else s.freq_weeks end,
        price_from = p_price_from, price_to = coalesce(p_price_to, p_price_from), starts_at = v_start, duration_min = p_duration, buffer_min = v_buf,
        status = 'confirmed', client_name = coalesce(nullif(trim(p_name),''), b.client_name), client_phone = v_phone, client_email = p_email,
        note = trim(coalesce(p_note,''))
      where id = p_id;
  end if;
  return b.id;
exception when exclusion_violation then
  raise exception 'O tej godzinie jest już inna wizyta albo przerwa. Wybierz inną godzinę.';
end $$;

-- Przerwa w ciągu dnia (obiad, sprawa prywatna). Klienci widzą ten czas jako zajęty, bez opisu.
create function public.staff_save_break(p_id uuid, p_staff text, p_date date, p_time time, p_duration int, p_label text)
returns uuid language plpgsql security definer set search_path = '' as
$$ declare b public.bookings; v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw'; v_label text := coalesce(nullif(trim(p_label),''), 'Przerwa');
begin
  if p_id is not null then
    select * into b from public.bookings where id = p_id for update;
    perform private.require_manage(b.staff_id);
    if b.kind <> 'break' or b.status <> 'confirmed' then raise exception 'Tej przerwy już nie ma. Odśwież panel.'; end if;
  end if;
  perform private.require_manage(p_staff);
  if v_start is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  if p_date not between current_date - 366 and current_date + 731 then raise exception 'Sprawdź datę przerwy.'; end if;
  if p_duration is null or p_duration not between 5 and 720 then raise exception 'Wybierz czas trwania.'; end if;
  if (p_date + p_time) + make_interval(mins => p_duration) > p_date + 1 then raise exception 'Przerwa musi skończyć się tego samego dnia.'; end if;
  if length(v_label) > 80 then raise exception 'Opis przerwy może mieć najwyżej 80 znaków.'; end if;
  update public.bookings set buffer_min = extract(epoch from v_start - ends_at)::int / 60
    where staff_id = p_staff and status in ('pending','confirmed') and ends_at <= v_start and busy_until > v_start and id is distinct from p_id;
  if p_id is null then
    insert into public.bookings (kind, staff_id, service_name, price_from, price_to, starts_at, duration_min, ends_at, busy_until, status, source, client_name)
      values ('break', p_staff, v_label, 0, 0, v_start, p_duration, v_start, v_start, 'confirmed', 'staff', v_label) returning * into b;
  else
    update public.bookings set staff_id = p_staff, service_name = v_label, client_name = v_label, starts_at = v_start, duration_min = p_duration where id = p_id;
  end if;
  return b.id;
exception when exclusion_violation then
  raise exception 'O tej godzinie jest już inna wizyta albo przerwa. Wybierz inną godzinę.';
end $$;

-- E-maile: klient dostaje potwierdzenie także wtedy, gdy zapisał go fryzjer, a fryzjer wie, że klient przełożył wizytę.
create or replace function private.bookings_after() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if tg_op = 'INSERT' then
    if new.source = 'client' then
      perform private.notify(new, 'received', 'client');
      perform private.notify(new, 'received', 'staff');
    elsif new.kind = 'visit' and new.status = 'confirmed' and new.starts_at > now() then
      perform private.notify(new, 'confirmed', 'client');
    end if;
    return null;
  end if;
  if new.status = 'cancelled' and old.status in ('pending','confirmed') and new.starts_at > now() then
    perform private.notify(new, 'cancelled', case when new.cancelled_by = 'client' then 'staff' else 'client' end);
  elsif new.status in ('pending','confirmed') and new.starts_at is distinct from old.starts_at and current_setting('amaro.zmienia_klient', true) = 'tak' then
    perform private.notify(new, 'changed', 'staff');
  elsif new.status = 'confirmed' and old.status = 'pending' then
    perform private.notify(new, 'confirmed', 'client');
  elsif new.status in ('pending','confirmed') and new.starts_at is distinct from old.starts_at then
    perform private.notify(new, 'changed', 'client');
  end if;
  return null;
end $$;

revoke execute on function public.staff_save_visit(uuid,bigint,date,time,int,numeric,numeric,text,text,text,text),
  public.staff_save_break(uuid,text,date,time,int,text) from public, anon;
grant execute on function public.staff_save_visit(uuid,bigint,date,time,int,numeric,numeric,text,text,text,text),
  public.staff_save_break(uuid,text,date,time,int,text) to authenticated;
