-- ===== PANEL FRYZJERA =====

create function public.staff_me() returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('staffId', staff_id, 'isAdmin', is_admin) from public.staff_accounts where user_id = auth.uid() $$;

create function public.staff_data() returns jsonb language plpgsql stable security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  return jsonb_build_object(
    'bookings', (select coalesce(jsonb_agg(private.booking_json(b, true) order by b.starts_at desc), '[]') from public.bookings b
       where private.can_manage(b.staff_id) and b.status <> 'cancelled' and b.starts_at > now() - interval '400 days'),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('staffId',staff_id,'phone',phone,'note',note)), '[]') from public.client_notes
       where private.can_manage(staff_id)));
end $$;

create function public.staff_add_booking(p_service bigint, p_date date, p_time time, p_name text, p_phone text)
returns uuid language plpgsql security definer set search_path = '' as
$$ declare s public.services; v_buf int; v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw'; v_id uuid;
begin
  select * into s from public.services where id = p_service and active;
  perform private.require_manage(s.staff_id);
  if v_start is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  select buffer_min into v_buf from public.settings;
  insert into public.bookings (staff_id, service_id, service_name, price_from, price_to, freq_weeks, starts_at, duration_min, buffer_min,
      ends_at, busy_until, status, source, client_name, client_phone)
    values (s.staff_id, s.id, s.name, s.price_from, s.price_to, s.freq_weeks, v_start, s.duration_min, v_buf, v_start, v_start,
      'confirmed', 'staff', coalesce(nullif(trim(p_name),''), 'Klient tel.'), case when coalesce(trim(p_phone),'') <> '' then private.phone(p_phone) end)
    returning id into v_id;
  return v_id;
exception when exclusion_violation then
  raise exception 'Ta wizyta nachodzi na inną. Wybierz inną godzinę.';
end $$;

create function public.staff_update_booking(p_id uuid, p_time time, p_duration int, p_price_from numeric, p_price_to numeric, p_status text)
returns void language plpgsql security definer set search_path = '' as
$$ declare b public.bookings;
begin
  select * into b from public.bookings where id = p_id for update;
  perform private.require_manage(b.staff_id);
  if b.status = 'cancelled' then raise exception 'Ta wizyta została już odwołana. Odśwież panel.'; end if;
  if p_status in ('completed','no_show') and b.starts_at > now() then raise exception 'Ta wizyta jeszcze się nie zaczęła.'; end if;
  update public.bookings set
    starts_at = case when p_time is null then starts_at
      else ((starts_at at time zone 'Europe/Warsaw')::date + p_time) at time zone 'Europe/Warsaw' end,
    duration_min = coalesce(p_duration, duration_min),
    price_from = coalesce(p_price_from, price_from), price_to = coalesce(p_price_to, p_price_from, price_to),
    status = coalesce(p_status, status),
    cancelled_by = case when p_status = 'cancelled' then 'staff' end
  where id = p_id;
exception when exclusion_violation then
  raise exception 'Ta zmiana nachodzi na inną wizytę.';
end $$;

-- Wydłuża wizytę i przesuwa następną. Udaje się całość albo nic.
create function public.staff_extend_and_shift(p_id uuid, p_duration int) returns void language plpgsql security definer set search_path = '' as
$$ declare b public.bookings; n public.bookings; v_until timestamptz;
begin
  select * into b from public.bookings where id = p_id for update;
  perform private.require_manage(b.staff_id);
  v_until := b.starts_at + make_interval(mins => p_duration + b.buffer_min);
  select * into n from public.bookings where staff_id = b.staff_id and status in ('pending','confirmed') and starts_at > b.starts_at
    order by starts_at limit 1 for update;
  if n.id is not null and n.starts_at < v_until then
    if (v_until at time zone 'Europe/Warsaw')::date <> (n.starts_at at time zone 'Europe/Warsaw')::date then
      raise exception 'Następna wizyta wypadłaby innego dnia. Przełóż ją ręcznie.'; end if;
    update public.bookings set starts_at = v_until where id = n.id;
  end if;
  update public.bookings set duration_min = p_duration where id = p_id;
exception when exclusion_violation then
  raise exception 'Przesunięta wizyta nachodzi na jeszcze kolejną. Ustaw godziny ręcznie.';
end $$;

create function public.staff_approve(p_ids uuid[]) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  update public.bookings set status = 'confirmed' where id = any(p_ids) and status = 'pending' and private.can_manage(staff_id);
end $$;

create function public.staff_save_note(p_staff text, p_phone text, p_note text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(p_staff);
  p_phone := private.phone(p_phone);
  if coalesce(trim(p_note),'') = '' then delete from public.client_notes where staff_id = p_staff and phone = p_phone; return; end if;
  insert into public.client_notes (staff_id, phone, note) values (p_staff, p_phone, trim(p_note))
    on conflict (staff_id, phone) do update set note = excluded.note, updated_at = now();
end $$;

create function public.staff_save_profile(p_staff text, p_data jsonb) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(p_staff);
  if p_data ? 'schedule' and (select count(*) from generate_series(0,6) d where private.valid_hours(p_data->'schedule'->d::text)) <> 7 then
    raise exception 'Godzina zamknięcia musi być późniejsza niż otwarcia.'; end if;
  if p_data ? 'customDates' and (jsonb_typeof(p_data->'customDates') <> 'object' or exists (
      select 1 from jsonb_each(p_data->'customDates') e where e.key !~ '^\d{4}-\d{2}-\d{2}$' or not private.valid_hours(e.value))) then
    raise exception 'Godzina zamknięcia musi być późniejsza niż otwarcia.'; end if;
  if p_data ? 'blockedDates' and (jsonb_typeof(p_data->'blockedDates') <> 'array' or exists (
      select 1 from jsonb_array_elements(p_data->'blockedDates') e where e #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$')) then
    raise exception 'Nieprawidłowa data urlopu.'; end if;
  update public.staff set
    schedule = coalesce(p_data->'schedule', schedule), custom_dates = coalesce(p_data->'customDates', custom_dates),
    blocked_dates = coalesce(p_data->'blockedDates', blocked_dates),
    theme = coalesce(p_data->>'theme', theme), accent = coalesce(p_data->>'accent', accent)
  where id = p_staff;
end $$;

create function public.staff_save_service(p_id bigint, p_staff text, p_name text, p_desc text, p_duration int, p_freq int, p_price_from numeric, p_price_to numeric)
returns bigint language plpgsql security definer set search_path = '' as
$$ declare v_id bigint;
begin
  if p_id is null then
    perform private.require_manage(p_staff);
    insert into public.services (staff_id, category, name, description, duration_min, freq_weeks, price_from, price_to)
      values (p_staff, p_staff, trim(p_name), trim(coalesce(p_desc,'')), p_duration, p_freq, p_price_from, coalesce(p_price_to, p_price_from)) returning id into v_id;
  else
    perform private.require_manage((select staff_id from public.services where id = p_id));
    update public.services set duration_min = p_duration, freq_weeks = p_freq, price_from = p_price_from, price_to = coalesce(p_price_to, p_price_from)
      where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

create function public.staff_delete_service(p_id bigint) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage((select staff_id from public.services where id = p_id));
  update public.services set active = false where id = p_id;
end $$;

create function public.staff_gallery_add(p_before text, p_after text, p_label text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  insert into public.gallery (before_url, after_url, label) values (p_before, p_after, trim(p_label));
end $$;

create function public.staff_gallery_delete(p_id bigint) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  delete from public.gallery where id = p_id;
end $$;

create function public.admin_save_settings(p_buffer int, p_horizon int) returns void language plpgsql security definer set search_path = '' as
$$ begin
  if not private.is_admin() then raise exception 'To ustawienie zmienia tylko administrator.' using errcode = '42501'; end if;
  update public.settings set buffer_min = coalesce(p_buffer, buffer_min), horizon_days = coalesce(p_horizon, horizon_days) where id;
end $$;

create function public.admin_add_staff(p_name text, p_role text, p_phone text, p_theme text) returns text language plpgsql security definer set search_path = '' as
$$ declare v_id text := 'os' || substr(replace(gen_random_uuid()::text,'-',''), 1, 10);
begin
  if not private.is_admin() then raise exception 'Osoby dodaje tylko administrator.' using errcode = '42501'; end if;
  insert into public.staff (id, name, role, phone, bio, theme, schedule)
    select v_id, trim(p_name), trim(p_role), trim(coalesce(p_phone,'')), trim(p_role), p_theme, schedule from public.staff order by sort limit 1;
  return v_id;
end $$;

-- ===== WYSYŁKA POWIADOMIEŃ (tylko serwer) =====

create function public.claim_notifications(p_limit int default 20) returns jsonb language plpgsql security definer set search_path = '' as
$$ declare v jsonb;
begin
  -- Przypomnienie dobę przed wizytą. Zapisy z ostatniej chwili go nie potrzebują.
  insert into public.notifications (booking_id, kind, recipient, revision)
    select id, 'reminder', 'client', revision from public.bookings
    where status = 'confirmed' and client_email is not null and starts_at between now() + interval '2 hours' and now() + interval '24 hours'
      and created_at < now() - interval '3 hours'
    on conflict do nothing;
  -- Nieaktualnych wiadomości nie wysyłamy.
  update public.notifications n set status = 'skipped' from public.bookings b
    where b.id = n.booking_id and n.status in ('queued','sending')
      and (b.starts_at < now() or n.revision < b.revision or n.created_at < now() - interval '1 day'
        or (b.status <> 'confirmed' and n.kind in ('confirmed','reminder')) or (b.status = 'cancelled' and n.kind <> 'cancelled'));
  update public.notifications set status = 'failed' where status = 'sending' and attempts >= 5 and claimed_at < now() - interval '10 minutes';
  with picked as (
    select id from public.notifications where channel = 'email'
      and ((status = 'queued' and (claimed_at is null or claimed_at < now() - make_interval(mins => attempts * attempts)))
        or (status = 'sending' and claimed_at < now() - interval '10 minutes'))
    order by created_at limit p_limit for update skip locked
  ), taken as (
    update public.notifications n set status = 'sending', attempts = attempts + 1, claimed_at = now() from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(private.booking_json(b, true) || jsonb_build_object('notificationId', t.id, 'kind', t.kind, 'recipient', t.recipient,
      'token', case when t.recipient = 'client' then b.manage_token end,
      'to', case when t.recipient = 'client' then jsonb_build_array(b.client_email) else
        (select coalesce(jsonb_agg(notify_email), '[]') from public.staff_accounts a where a.staff_id = b.staff_id and notify_email is not null) end)), '[]')
    into v from taken t join public.bookings b on b.id = t.booking_id;
  return v;
end $$;

create function public.finish_notification(p_id uuid, p_ok boolean, p_error text) returns void language sql security definer set search_path = '' as
$$ update public.notifications set
     status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end,
     sent_at = case when p_ok then now() end, last_error = left(p_error, 300)
   where id = p_id and status = 'sending' $$;

-- ===== UPRAWNIENIA DO FUNKCJI =====
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function public.public_data(), public.my_bookings(uuid[]), public.cancel_my_booking(uuid),
  public.create_booking(uuid,bigint,date,time,int,text,text,text,text,boolean) to anon, authenticated;
grant execute on function public.staff_me(), public.staff_data(), public.staff_add_booking(bigint,date,time,text,text),
  public.staff_update_booking(uuid,time,int,numeric,numeric,text), public.staff_extend_and_shift(uuid,int), public.staff_approve(uuid[]),
  public.staff_save_note(text,text,text), public.staff_save_profile(text,jsonb),
  public.staff_save_service(bigint,text,text,text,int,int,numeric,numeric), public.staff_delete_service(bigint),
  public.staff_gallery_add(text,text,text), public.staff_gallery_delete(bigint), public.admin_save_settings(int,int),
  public.admin_add_staff(text,text,text,text) to authenticated;
grant execute on function public.claim_notifications(int), public.finish_notification(uuid,boolean,text) to service_role;
grant usage on schema private to authenticated;
grant execute on function private.my_staff_id() to authenticated;
