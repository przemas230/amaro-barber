-- Konto klienta: numer telefonu potwierdzony kodem SMS i, jeśli ktoś chce, konto Google.
-- Rezerwacja bez konta działa jak dotąd. Konto pokazuje te same wizyty na każdym urządzeniu.

alter table public.bookings add column client_user_id uuid references auth.users(id) on delete set null;
create index bookings_client_user on public.bookings (client_user_id) where client_user_id is not null;

-- Wizyta zapisana po zalogowaniu należy do konta. Konta fryzjerów nie są kontami klientów.
create function private.bookings_konto() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  new.client_user_id := case when new.source = 'client' and private.my_staff_id() is null then auth.uid() end;
  return new;
end $$;
create trigger bookings_konto before insert on public.bookings for each row execute function private.bookings_konto();

-- Numer z konta, ale tylko potwierdzony kodem. Supabase trzyma go bez plusa.
create function private.my_phone() returns text language sql stable security definer set search_path = '' as
$$ select '+' || phone from auth.users where id = auth.uid() and phone_confirmed_at is not null and phone ~ '^48[0-9]{9}$' $$;

create or replace function public.my_bookings(p_tokens uuid[]) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(private.booking_json(b, false)), '[]') from public.bookings b
   where status <> 'cancelled' and kind = 'visit' and (manage_token = any(p_tokens[1:100])
     or (auth.uid() is not null and client_user_id = auth.uid())
     or client_phone = private.my_phone()) $$;

-- Klient sam przekłada wizytę do tej samej osoby. Nowy termin znowu czeka na zatwierdzenie.
create function public.move_my_booking(p_token uuid, p_date date, p_time time) returns jsonb language plpgsql security definer set search_path = '' as
$$ declare b public.bookings; cfg public.settings; h record; v_start timestamptz := (p_date + p_time) at time zone 'Europe/Warsaw';
begin
  select * into b from public.bookings where manage_token = p_token and kind = 'visit' for update;
  if not found or b.status not in ('pending','confirmed') or b.starts_at <= now() then
    raise exception 'Tej wizyty nie można już przełożyć online. Zadzwoń do salonu.'; end if;
  if v_start is null then raise exception 'Wybierz dzień i godzinę.'; end if;
  if v_start = b.starts_at then return private.booking_json(b, false); end if;
  if b.revision > 5 then raise exception 'Ta wizyta była już kilka razy przekładana. Zadzwoń do salonu.'; end if;
  select * into cfg from public.settings;
  if v_start <= now() then raise exception 'Ta godzina już minęła. Wybierz inną.'; end if;
  if p_date > (now() at time zone 'Europe/Warsaw')::date + cfg.horizon_days then
    raise exception 'Zapisy są otwarte na % dni do przodu.', cfg.horizon_days; end if;
  h := private.day_hours(b.staff_id, p_date);
  if not h.is_open then raise exception 'W tym dniu salon nie przyjmuje. Wybierz inny dzień.'; end if;
  if extract(second from p_time) <> 0 or extract(minute from p_time)::int % 15 <> 0
     or p_time < h.opens or (p_date + p_time) + make_interval(mins => b.duration_min + cfg.buffer_min) > p_date + h.closes then
    raise exception 'Ta godzina jest poza grafikiem. Wybierz inną.'; end if;
  perform set_config('amaro.zmienia_klient', 'tak', true);
  update public.bookings set starts_at = v_start, buffer_min = cfg.buffer_min, status = 'pending' where id = b.id returning * into b;
  perform set_config('amaro.zmienia_klient', '', true);
  return private.booking_json(b, false);
exception when exclusion_violation then
  raise exception 'Ten termin właśnie ktoś zajął. Wybierz inną godzinę.';
end $$;

-- Hamulec kosztów: każdy SMS z kodem jest płatny, więc liczymy je na numer i na cały salon.
create table private.sms_codes (phone_hash text not null, at timestamptz not null default now());
create index sms_codes_at on private.sms_codes (at);
alter table private.sms_codes enable row level security;
create function public.claim_sms_code(p_phone text) returns boolean language plpgsql security definer set search_path = '' as
$$ begin
  perform pg_advisory_xact_lock(hashtextextended('sms_codes', 0));
  delete from private.sms_codes where at < now() - interval '1 day';
  if p_phone !~ '^48[4-8][0-9]{8}$' or (select count(*) >= 100 or count(*) filter (where phone_hash = md5(p_phone)) >= 5 from private.sms_codes) then return false; end if;
  insert into private.sms_codes (phone_hash) values (md5(p_phone));
  return true;
end $$;

revoke execute on function public.move_my_booking(uuid,date,time), public.claim_sms_code(text) from public, anon, authenticated;
grant execute on function public.move_my_booking(uuid,date,time) to anon, authenticated;
grant execute on function public.claim_sms_code(text) to service_role;

-- Usuwanie danych klienta (migracja 13) obejmuje teraz także jego konto.
create or replace function private.zapomnij_wizyty(p_ids uuid[]) returns int language plpgsql security definer set search_path = '' as
$$ declare v int;
begin
  update public.bookings set client_name = 'Dane usunięte', client_phone = null, client_email = null, client_user_id = null, note = '',
      marketing_consent_at = null, manage_token = gen_random_uuid()
    where id = any(p_ids);
  get diagnostics v = row_count;
  return v;
end $$;
create or replace function public.admin_forget_client(p_phone text) returns int language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  if not private.is_admin() then raise exception 'Dane klienta usuwa tylko administrator.' using errcode = '42501'; end if;
  v_phone := private.phone(p_phone);
  if exists (select 1 from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) then
    raise exception 'Ten klient ma nadchodzącą wizytę. Najpierw ją odwołaj.'; end if;
  delete from public.client_notes where phone = v_phone;
  delete from auth.users u where '+' || u.phone = v_phone and not exists (select 1 from public.staff_accounts a where a.user_id = u.id);
  return private.zapomnij_wizyty(array(select id from public.bookings where client_phone = v_phone));
end $$;
revoke execute on function private.bookings_konto(), private.my_phone() from public, anon, authenticated;
