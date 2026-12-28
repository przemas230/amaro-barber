-- Prośby o telefon: klient, który nie znalazł terminu albo woli porozmawiać, zostawia numer.
-- Fryzjer oddzwania i sam umawia wizytę, także poza godzinami pracy.
-- UWAGA: najpierw wdróż funkcję wyslij-powiadomienia, bo starsza nie zna tego rodzaju wiadomości.

-- Załatwiona prośba znika z tabeli. Numer zostaje tylko przy wizycie, jeśli do niej doszło.
create table public.callbacks (
  id uuid primary key,
  staff_id text not null references public.staff(id) on delete cascade,
  service_id bigint not null references public.services(id) on delete cascade,
  duration_min int not null check (duration_min between 5 and 720),
  client_name text not null check (length(client_name) between 2 and 80),
  client_phone text not null check (client_phone ~ '^\+48[0-9]{9}$'),
  dayparts text[] not null default '{}' check (dayparts <@ array['rano','popoludnie','wieczor']),
  note text not null default '' check (length(note) <= 500),
  -- Termin ustalony wstępnie przez fryzjera, na przykład gdy inny klient ma go dopiero zwolnić.
  wish_at timestamptz,
  attempts int not null default 0,
  last_attempt_at timestamptz,
  created_at timestamptz not null default now()
);
create index callbacks_phone on public.callbacks (client_phone);
create index callbacks_staff on public.callbacks (staff_id);
create index callbacks_service on public.callbacks (service_id);
alter table public.callbacks enable row level security;
revoke all on public.callbacks from anon, authenticated;

create function private.callback_json(c public.callbacks) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object('id', c.id, 'staffId', c.staff_id, 'serviceId', c.service_id, 'durationMin', c.duration_min,
    'staffName', (select name from public.staff where id = c.staff_id), 'serviceName', (select name from public.services where id = c.service_id),
    'clientName', c.client_name, 'clientPhone', c.client_phone, 'dayparts', c.dayparts, 'note', c.note, 'attempts', c.attempts,
    'lastAttempt', to_char(c.last_attempt_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD HH24:MI'),
    'created', to_char(c.created_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD HH24:MI'),
    'date', to_char(c.wish_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'), 'time', to_char(c.wish_at at time zone 'Europe/Warsaw', 'HH24:MI')) $$;

-- ===== LIMIT ZAPYTAŃ =====
-- Wspólny dla rezerwacji i próśb o telefon. Wcześniej był częścią wyzwalacza bookings_limits.
create function private.limit_sieci() returns void language plpgsql security definer set search_path = '' as
$$ declare v_ip inet; v_key text; v_hour int; v_day int;
begin
  begin
    v_ip := (nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip')::inet;
  exception when others then v_ip := null;
  end;
  if v_ip is null then return; end if;
  -- W IPv6 jedno łącze ma całą sieć /64, więc liczymy ją jako jeden adres.
  if family(v_ip) = 6 then v_ip := network(set_masklen(v_ip, 64)); end if;
  v_key := 'siec:' || md5(v_ip::text);
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  select count(*) filter (where at > now() - interval '1 hour'), count(*) into v_hour, v_day
    from private.rate_events where key = v_key and at > now() - interval '1 day';
  if v_hour >= 10 or v_day >= 25 then
    raise exception 'Za dużo prób w krótkim czasie. Spróbuj później albo zadzwoń do salonu.'; end if;
  insert into private.rate_events (key) values (v_key);
end $$;

create or replace function private.bookings_limits() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if new.source <> 'client' then return new; end if;
  if new.client_email is not null then
    perform pg_advisory_xact_lock(hashtextextended('email:' || new.client_email, 0));
    if (select count(*) from public.bookings where client_email = new.client_email and status in ('pending','confirmed') and starts_at > now()) >= 5 then
      raise exception 'Na ten adres e-mail jest już 5 zaplanowanych wizyt. Zadzwoń do salonu, aby dodać kolejną.'; end if;
  end if;
  perform private.limit_sieci();
  return new;
end $$;

-- ===== WIADOMOŚĆ DO FRYZJERA =====
alter table public.notifications alter column booking_id drop not null;
alter table public.notifications add column callback_id uuid references public.callbacks(id) on delete cascade;
alter table public.notifications add constraint notifications_czego check ((booking_id is null) <> (callback_id is null) and (callback_id is null) = (kind <> 'callback'));
create index notifications_callback on public.notifications (callback_id) where callback_id is not null;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('received','confirmed','changed','cancelled','reminder','request','request_yes','request_no','callback'));
alter table public.notifications drop constraint notifications_jedna;
alter table public.notifications add constraint notifications_jedna
  unique nulls not distinct (booking_id, kind, channel, recipient, revision, request_id, callback_id);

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
  update public.notifications set status = 'skipped'
    where kind = 'callback' and status in ('queued','sending') and created_at < now() - interval '1 day';
  update public.notifications set status = 'failed' where status = 'sending' and attempts >= 5 and claimed_at < now() - interval '10 minutes';
  with picked as (
    select id from public.notifications where channel = 'email'
      and ((status = 'queued' and (claimed_at is null or claimed_at < now() - make_interval(mins => attempts * attempts)))
        or (status = 'sending' and claimed_at < now() - interval '10 minutes'))
    order by created_at limit p_limit for update skip locked
  ), taken as (
    update public.notifications n set status = 'sending', attempts = attempts + 1, claimed_at = now() from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(case when c.id is not null then private.callback_json(c) else private.booking_json(b, true) end
      || jsonb_build_object('notificationId', t.id, 'kind', t.kind, 'recipient', t.recipient,
      'token', case when t.recipient = 'client' then b.manage_token end,
      'request', (select private.request_json(r) from public.move_requests r where r.id = t.request_id),
      'to', case when t.recipient = 'client' then jsonb_build_array(b.client_email) else private.staff_emails(coalesce(c.staff_id, b.staff_id)) end)), '[]')
    into v from taken t left join public.bookings b on b.id = t.booking_id left join public.callbacks c on c.id = t.callback_id;
  return v;
end $$;

-- ===== KLIENT =====
create function public.ask_callback(p_id uuid, p_service bigint, p_extra int, p_name text, p_phone text, p_dayparts text[], p_note text)
returns void language plpgsql security definer set search_path = '' as
$$ declare s public.services; v_phone text;
begin
  if p_id is null then raise exception 'Odśwież stronę i spróbuj ponownie.'; end if;
  select * into s from public.services where id = p_service and active;
  if not found then raise exception 'Ta usługa nie jest już dostępna. Odśwież stronę.'; end if;
  if p_extra is null or p_extra not in (0,15,30) then raise exception 'Wybierz czas wizyty.'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 80 then raise exception 'Podaj imię i nazwisko.'; end if;
  if length(coalesce(p_note,'')) > 300 then raise exception 'Wiadomość może mieć najwyżej 300 znaków.'; end if;
  if not coalesce(p_dayparts, '{}') <@ array['rano','popoludnie','wieczor'] then raise exception 'Nieznana pora dnia.'; end if;
  v_phone := private.phone(p_phone);
  -- Ponowione wysłanie tego samego formularza nie tworzy drugiej prośby.
  if exists (select 1 from public.callbacks where id = p_id) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('telefon:' || v_phone, 0));
  if (select count(*) from public.callbacks where client_phone = v_phone) >= 3 then
    raise exception 'Mamy już prośby o telefon na ten numer. Oddzwonimy najszybciej, jak się da.'; end if;
  perform private.limit_sieci();
  insert into public.callbacks (id, staff_id, service_id, duration_min, client_name, client_phone, dayparts, note)
    values (p_id, s.staff_id, s.id, s.duration_min + p_extra, trim(p_name), v_phone,
      array(select distinct x from unnest(p_dayparts) x order by x), trim(coalesce(p_note,'')))
    on conflict (id) do nothing;
  if found then insert into public.notifications (callback_id, kind, recipient, revision) values (p_id, 'callback', 'staff', 1); end if;
end $$;

-- ===== PANEL =====
-- Fryzjer zapisuje klienta na listę albo dopisuje termin, na który klient czeka.
create function public.staff_save_callback(p_id uuid, p_service bigint, p_duration int, p_name text, p_phone text, p_date date, p_time time)
returns void language plpgsql security definer set search_path = '' as
$$ declare s public.services; v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw';
begin
  select * into s from public.services where id = p_service;
  if not found then raise exception 'Wybierz usługę.'; end if;
  perform private.require_profile(s.staff_id);
  if p_id is null then raise exception 'Odśwież panel i spróbuj ponownie.'; end if;
  if v_start is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 80 then raise exception 'Wpisz imię klienta.'; end if;
  if p_duration is null or p_duration not between 5 and 720 then raise exception 'Wybierz czas trwania.'; end if;
  insert into public.callbacks (id, staff_id, service_id, duration_min, client_name, client_phone, wish_at)
    values (p_id, s.staff_id, s.id, p_duration, trim(p_name), private.phone(p_phone), v_start)
    on conflict (id) do update set staff_id = excluded.staff_id, service_id = excluded.service_id, duration_min = excluded.duration_min,
      client_name = excluded.client_name, client_phone = excluded.client_phone, wish_at = excluded.wish_at;
end $$;

create function public.staff_callback_missed(p_id uuid) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  update public.callbacks set attempts = attempts + 1, last_attempt_at = now() where id = p_id;
  if not found then raise exception 'Tej prośby już nie ma na liście.'; end if;
end $$;

create function public.staff_close_callback(p_id uuid) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  delete from public.callbacks where id = p_id;
end $$;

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
    'callbacks', (select coalesce(jsonb_agg(private.callback_json(c) order by c.created_at), '[]') from public.callbacks c),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('staffId',staff_id,'phone',phone,'note',note)), '[]') from public.client_notes
       where private.can_manage(staff_id)));
end $$;

-- Usunięcie danych klienta obejmuje też jego prośby o telefon.
create or replace function public.admin_forget_client(p_phone text) returns int language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  if not private.is_admin() then raise exception 'Dane klienta usuwa tylko administrator.' using errcode = '42501'; end if;
  v_phone := private.phone(p_phone);
  if exists (select 1 from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) then
    raise exception 'Ten klient ma nadchodzącą wizytę. Najpierw ją odwołaj.'; end if;
  delete from public.client_notes where phone = v_phone;
  delete from public.client_prefs where phone = v_phone;
  delete from public.callbacks where client_phone = v_phone;
  delete from public.move_requests r using public.bookings b where b.id = r.booking_id and b.client_phone = v_phone;
  delete from auth.users u where '+' || u.phone = v_phone and not exists (select 1 from public.staff_accounts a where a.user_id = u.id);
  return private.zapomnij_wizyty(array(select id from public.bookings where client_phone = v_phone));
end $$;

revoke execute on function private.callback_json(public.callbacks), private.limit_sieci(),
  public.ask_callback(uuid,bigint,int,text,text,text[],text), public.staff_save_callback(uuid,bigint,int,text,text,date,time),
  public.staff_callback_missed(uuid), public.staff_close_callback(uuid) from public, anon, authenticated;
grant execute on function public.ask_callback(uuid,bigint,int,text,text,text[],text) to anon, authenticated;
grant execute on function public.staff_save_callback(uuid,bigint,int,text,text,date,time),
  public.staff_callback_missed(uuid), public.staff_close_callback(uuid) to authenticated;
