-- Prośby do klientów o inną godzinę i preferowane pory dnia.
-- Fryzjer proponuje nowy termin, a wizyta zmienia się dopiero po zgodzie klienta.
-- UWAGA: najpierw wdróż funkcję wyslij-powiadomienia, bo starsza nie zna nowych rodzajów wiadomości.

create table public.client_prefs (
  phone text primary key check (phone ~ '^\+48[0-9]{9}$'),
  dayparts text[] not null check (cardinality(dayparts) between 1 and 3 and dayparts <@ array['rano','popoludnie','wieczor']),
  set_by text not null check (set_by in ('client','staff')),
  updated_at timestamptz not null default now()
);

create table public.move_requests (
  -- Identyfikator jest też tajnym linkiem dla klienta. Pozwala tylko odpowiedzieć na tę jedną prośbę.
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  revision int not null,
  new_starts_at timestamptz not null,
  -- Wizyta, która wydłuży się po zgodzie, na przykład z 45 do 60 minut.
  extend_id uuid references public.bookings(id) on delete cascade,
  extend_revision int,
  extend_to int check (extend_to between 5 and 720),
  status text not null default 'open' check (status in ('open','accepted','declined','withdrawn')),
  answered_by text check (answered_by in ('client','staff')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  check ((extend_id is null) = (extend_to is null) and (extend_id is null) = (extend_revision is null))
);
create unique index move_requests_one_open on public.move_requests (booking_id) where status = 'open';
create index move_requests_booking on public.move_requests (booking_id);
create index move_requests_extend on public.move_requests (extend_id) where extend_id is not null;

alter table public.client_prefs enable row level security;
alter table public.move_requests enable row level security;
revoke all on public.client_prefs, public.move_requests from anon, authenticated;

-- Prośba jest aktualna, dopóki obie wizyty stoją tam, gdzie stały, a proponowany czas jest wolny.
create function private.request_ok(r public.move_requests) returns boolean language sql stable security definer set search_path = '' as
$$ select r.status = 'open' and r.new_starts_at > now() and exists (
    select 1 from public.bookings b left join public.bookings e on e.id = r.extend_id
    where b.id = r.booking_id and b.status in ('pending','confirmed') and b.revision = r.revision and b.starts_at > now()
      and (r.extend_id is null or (e.status in ('pending','confirmed') and e.revision = r.extend_revision and e.staff_id = b.staff_id
        and e.duration_min < r.extend_to and e.starts_at + make_interval(mins => r.extend_to) <= r.new_starts_at))
      and not exists (select 1 from public.bookings o where o.staff_id = b.staff_id and o.status in ('pending','confirmed')
        and o.id <> b.id and o.id is distinct from r.extend_id
        and ((o.starts_at < r.new_starts_at + make_interval(mins => b.duration_min) and o.ends_at > r.new_starts_at)
          or (r.extend_id is not null and o.starts_at < e.starts_at + make_interval(mins => r.extend_to) and o.ends_at > e.starts_at)))) $$;

create function private.request_json(r public.move_requests) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object('id', r.id, 'date', to_char(r.new_starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'),
    'time', to_char(r.new_starts_at at time zone 'Europe/Warsaw', 'HH24:MI')) $$;

-- ===== WIADOMOŚCI =====
alter table public.notifications add column request_id uuid references public.move_requests(id) on delete cascade;
create index notifications_request on public.notifications (request_id) where request_id is not null;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('received','confirmed','changed','cancelled','reminder','request','request_yes','request_no'));
alter table public.notifications drop constraint notifications_booking_id_kind_channel_recipient_revision_key;
alter table public.notifications add constraint notifications_jedna
  unique nulls not distinct (booking_id, kind, channel, recipient, revision, request_id);

create or replace function public.claim_notifications(p_limit int default 20) returns jsonb language plpgsql security definer set search_path = '' as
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
        or (b.status <> 'confirmed' and n.kind in ('confirmed','reminder')) or (b.status = 'cancelled' and n.kind <> 'cancelled')
        or (n.kind = 'request' and not exists (select 1 from public.move_requests r where r.id = n.request_id and private.request_ok(r))));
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
      'request', (select private.request_json(r) from public.move_requests r where r.id = t.request_id),
      'to', case when t.recipient = 'client' then jsonb_build_array(b.client_email) else private.staff_emails(b.staff_id) end)), '[]')
    into v from taken t join public.bookings b on b.id = t.booking_id;
  return v;
end $$;

-- ===== PROŚBY =====
create function public.staff_ask_move(p_id uuid, p_date date, p_time time, p_extend uuid default null, p_extend_to int default null)
returns uuid language plpgsql security definer set search_path = '' as
$$ declare b public.bookings; r public.move_requests; v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw';
begin
  select * into b from public.bookings where id = p_id for update;
  perform private.require_profile(b.staff_id);
  if b.kind <> 'visit' or b.status not in ('pending','confirmed') or b.starts_at <= now() then
    raise exception 'O zmianę tej wizyty nie można już poprosić. Odśwież panel.'; end if;
  if b.client_phone is null and b.client_email is null then raise exception 'Przy tej wizycie nie ma telefonu ani e-maila klienta.'; end if;
  if v_start is null or v_start = b.starts_at then raise exception 'Wybierz inną godzinę niż obecna.'; end if;
  if (p_date + p_time) + make_interval(mins => b.duration_min) > p_date + 1 then raise exception 'Wizyta musi skończyć się tego samego dnia.'; end if;
  -- Klient nie dostaje więcej niż 3 próśb o tę samą wizytę.
  if (select count(*) from public.move_requests where booking_id = b.id) >= 3 then
    raise exception 'O tę wizytę były już 3 prośby. Zadzwoń do klienta.'; end if;
  update public.move_requests set status = 'withdrawn', answered_by = 'staff', answered_at = now() where booking_id = b.id and status = 'open';
  insert into public.move_requests (booking_id, revision, new_starts_at, extend_id, extend_revision, extend_to)
    values (b.id, b.revision, v_start, p_extend, (select revision from public.bookings where id = p_extend), p_extend_to) returning * into r;
  if not private.request_ok(r) then raise exception 'Ta godzina nie jest wolna. Wybierz inną.'; end if;
  if b.client_email is not null then
    insert into public.notifications (booking_id, kind, recipient, revision, request_id) values (b.id, 'request', 'client', b.revision, r.id); end if;
  return r.id;
exception when check_violation then
  raise exception 'Nie udało się przygotować prośby. Odśwież panel.';
end $$;

-- Zgoda przesuwa wizytę i ewentualnie wydłuża poprzednią. Udaje się całość albo nic.
create function private.finish_request(p_id uuid, p_result text, p_by text) returns void language plpgsql security definer set search_path = '' as
$$ declare r public.move_requests; b public.bookings; v_buf int; v_next timestamptz;
begin
  -- Najpierw wizyty, potem prośba: ta sama kolejność blokad co w staff_ask_move.
  select * into r from public.move_requests where id = p_id;
  perform 1 from public.bookings where id in (r.booking_id, r.extend_id) order by id for update;
  select * into r from public.move_requests where id = p_id for update;
  if r.id is null or r.status <> 'open' then raise exception 'Ta prośba jest już zamknięta.'; end if;
  if p_result = 'accepted' then
    if not private.request_ok(r) then raise exception 'Ta godzina nie jest już wolna. Wizyta zostaje bez zmian.'; end if;
    select * into b from public.bookings where id = r.booking_id;
    select buffer_min into v_buf from public.settings;
    select min(starts_at) into v_next from public.bookings where staff_id = b.staff_id and status in ('pending','confirmed') and id <> b.id
      and starts_at >= r.new_starts_at + make_interval(mins => b.duration_min);
    v_buf := least(v_buf, coalesce(extract(epoch from v_next - r.new_starts_at)::int / 60 - b.duration_min, v_buf));
    update public.bookings set buffer_min = extract(epoch from r.new_starts_at - ends_at)::int / 60
      where staff_id = b.staff_id and status in ('pending','confirmed') and ends_at <= r.new_starts_at and busy_until > r.new_starts_at and id <> b.id;
    update public.bookings set starts_at = r.new_starts_at, buffer_min = v_buf, status = 'confirmed' where id = b.id returning * into b;
    if r.extend_id is not null then
      update public.bookings set duration_min = r.extend_to,
          buffer_min = least(buffer_min, extract(epoch from r.new_starts_at - starts_at)::int / 60 - r.extend_to) where id = r.extend_id;
    end if;
  end if;
  update public.move_requests set status = p_result, answered_by = p_by, answered_at = now() where id = r.id;
  if p_by = 'client' then
    insert into public.notifications (booking_id, kind, recipient, revision, request_id)
      select id, case when p_result = 'accepted' then 'request_yes' else 'request_no' end, 'staff', revision, r.id
      from public.bookings where id = r.booking_id;
  end if;
exception when exclusion_violation then
  raise exception 'Ta godzina nie jest już wolna. Wizyta zostaje bez zmian.';
end $$;

-- Odpowiedź przekazana przez telefon albo wycofanie prośby.
create function public.staff_close_request(p_id uuid, p_result text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_profile((select b.staff_id from public.move_requests r join public.bookings b on b.id = r.booking_id where r.id = p_id));
  if p_result is null or p_result not in ('accepted','declined','withdrawn') then raise exception 'Nieznana odpowiedź.'; end if;
  perform private.finish_request(p_id, p_result, 'staff');
end $$;

create function public.answer_request(p_id uuid, p_yes boolean) returns void language plpgsql security definer set search_path = '' as
$$ begin
  if p_yes is null then raise exception 'Wybierz odpowiedź.'; end if;
  perform private.finish_request(p_id, case when p_yes then 'accepted' else 'declined' end, 'client');
end $$;

-- Treść prośby dla osoby z linkiem, bez imienia i telefonu.
create function public.request_info(p_id uuid) returns jsonb language sql stable security definer set search_path = '' as
$$ select private.request_json(r) || jsonb_build_object('ok', private.request_ok(r), 'status', r.status,
     'serviceName', b.service_name, 'staffName', s.name, 'durationMin', b.duration_min,
     'nowDate', to_char(b.starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'), 'nowTime', to_char(b.starts_at at time zone 'Europe/Warsaw', 'HH24:MI'))
   from public.move_requests r join public.bookings b on b.id = r.booking_id join public.staff s on s.id = b.staff_id where r.id = p_id $$;

create or replace function public.my_bookings(p_tokens uuid[]) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(private.booking_json(b, false) || jsonb_build_object('request',
     (select private.request_json(r) from public.move_requests r where r.booking_id = b.id and private.request_ok(r)))), '[]') from public.bookings b
   where status <> 'cancelled' and kind = 'visit' and (manage_token = any(p_tokens[1:100])
     or (auth.uid() is not null and client_user_id = auth.uid())
     or client_phone = private.my_phone()) $$;

-- ===== PREFEROWANE PORY =====
create function private.save_hours(p_phone text, p_dayparts text[], p_by text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  if coalesce(cardinality(p_dayparts), 0) = 0 then delete from public.client_prefs where phone = p_phone; return; end if;
  if not p_dayparts <@ array['rano','popoludnie','wieczor'] then raise exception 'Nieznana pora dnia.'; end if;
  insert into public.client_prefs (phone, dayparts, set_by) values (p_phone, array(select distinct x from unnest(p_dayparts) x order by x), p_by)
    on conflict (phone) do update set dayparts = excluded.dayparts, set_by = excluded.set_by, updated_at = now();
end $$;

-- Klient wskazuje siebie tajnym identyfikatorem swojej wizyty.
create function public.save_my_hours(p_token uuid, p_dayparts text[]) returns void language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  select client_phone into v_phone from public.bookings where manage_token = p_token;
  if v_phone is null then raise exception 'Nie znaleziono Twojej wizyty. Odśwież stronę.'; end if;
  perform private.save_hours(v_phone, p_dayparts, 'client');
end $$;

create function public.staff_save_hours(p_phone text, p_dayparts text[]) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  perform private.save_hours(private.phone(p_phone), p_dayparts, 'staff');
end $$;

-- Panel dostaje dodatkowo pory klientów i prośby o nadchodzące wizyty.
create or replace function public.staff_data() returns jsonb language plpgsql stable security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  return jsonb_build_object(
    'bookings', (select coalesce(jsonb_agg(private.booking_json(b, true) order by b.starts_at desc), '[]') from public.bookings b
       where b.status <> 'cancelled' and (b.starts_at > now() - interval '400 days'
         or b.id in (select distinct on (o.staff_id, o.client_phone) o.id from public.bookings o
           where o.client_phone is not null and o.status <> 'cancelled' order by o.staff_id, o.client_phone, o.starts_at desc))),
    'prefs', (select coalesce(jsonb_agg(jsonb_build_object('phone', phone, 'dayparts', dayparts, 'setBy', set_by)), '[]') from public.client_prefs),
    'requests', (select coalesce(jsonb_agg(private.request_json(r) || jsonb_build_object('bookingId', r.booking_id, 'status', r.status, 'extendTo', r.extend_to) order by r.created_at), '[]')
       from public.move_requests r join public.bookings b on b.id = r.booking_id
       where b.starts_at > now() and b.status in ('pending','confirmed') and r.revision = b.revision and (r.status = 'declined' or private.request_ok(r))),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('staffId',staff_id,'phone',phone,'note',note)), '[]') from public.client_notes
       where private.can_manage(staff_id)));
end $$;

-- Usunięcie danych klienta obejmuje też jego pory i prośby.
create or replace function public.admin_forget_client(p_phone text) returns int language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  if not private.is_admin() then raise exception 'Dane klienta usuwa tylko administrator.' using errcode = '42501'; end if;
  v_phone := private.phone(p_phone);
  if exists (select 1 from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) then
    raise exception 'Ten klient ma nadchodzącą wizytę. Najpierw ją odwołaj.'; end if;
  delete from public.client_notes where phone = v_phone;
  delete from public.client_prefs where phone = v_phone;
  delete from public.move_requests r using public.bookings b where b.id = r.booking_id and b.client_phone = v_phone;
  delete from auth.users u where '+' || u.phone = v_phone and not exists (select 1 from public.staff_accounts a where a.user_id = u.id);
  return private.zapomnij_wizyty(array(select id from public.bookings where client_phone = v_phone));
end $$;

revoke execute on function private.request_ok(public.move_requests), private.request_json(public.move_requests), private.finish_request(uuid,text,text),
  private.save_hours(text,text[],text), public.staff_ask_move(uuid,date,time,uuid,int), public.staff_close_request(uuid,text), public.answer_request(uuid,boolean),
  public.request_info(uuid), public.save_my_hours(uuid,text[]), public.staff_save_hours(text,text[]) from public, anon, authenticated;
grant execute on function public.answer_request(uuid,boolean), public.request_info(uuid), public.save_my_hours(uuid,text[]) to anon, authenticated;
grant execute on function public.staff_ask_move(uuid,date,time,uuid,int), public.staff_close_request(uuid,text), public.staff_save_hours(text,text[]) to authenticated;
