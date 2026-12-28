-- Zaproszenia SMS dla klientów, którzy dawno nie byli. Fryzjer wysyła je ze swojego telefonu,
-- a baza pamięta kiedy, żeby nikt nie dostał kilku zaproszeń pod rząd od różnych osób.

create table public.client_reminders (
  phone text primary key check (phone ~ '^\+48[0-9]{9}$'),
  sent_at timestamptz not null default now()
);
alter table public.client_reminders enable row level security;
revoke all on public.client_reminders from anon, authenticated;

-- p_sent = false cofa oznaczenie, gdy SMS jednak nie wyszedł.
create function public.staff_mark_reminded(p_phone text, p_sent boolean) returns void language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  perform private.require_manage(private.my_staff_id());
  v_phone := private.phone(p_phone);
  if p_sent is not true then delete from public.client_reminders where phone = v_phone; return; end if;
  if not exists (select 1 from public.bookings where client_phone = v_phone and marketing_consent_at is not null) then
    raise exception 'Ten klient nie zgodził się na zaproszenia.'; end if;
  insert into public.client_reminders (phone) values (v_phone) on conflict (phone) do update set sent_at = now();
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
    'reminded', (select coalesce(jsonb_object_agg(phone, to_char(sent_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD')), '{}') from public.client_reminders),
    'requests', (select coalesce(jsonb_agg(private.request_json(r) || jsonb_build_object('bookingId', r.booking_id, 'status', r.status, 'extendTo', r.extend_to) order by r.created_at), '[]')
       from public.move_requests r join public.bookings b on b.id = r.booking_id
       where b.starts_at > now() and b.status in ('pending','confirmed') and r.revision = b.revision and (r.status = 'declined' or private.request_ok(r))),
    'callbacks', (select coalesce(jsonb_agg(private.callback_json(c) order by c.created_at), '[]') from public.callbacks c),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('staffId',staff_id,'phone',phone,'note',note)), '[]') from public.client_notes
       where private.can_manage(staff_id)));
end $$;

-- Usunięcie danych klienta obejmuje też datę zaproszenia.
create or replace function public.admin_forget_client(p_phone text) returns int language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  if not private.is_admin() then raise exception 'Dane klienta usuwa tylko administrator.' using errcode = '42501'; end if;
  v_phone := private.phone(p_phone);
  if exists (select 1 from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) then
    raise exception 'Ten klient ma nadchodzącą wizytę. Najpierw ją odwołaj.'; end if;
  delete from public.client_notes where phone = v_phone;
  delete from public.client_prefs where phone = v_phone;
  delete from public.client_reminders where phone = v_phone;
  delete from public.callbacks where client_phone = v_phone;
  delete from public.move_requests r using public.bookings b where b.id = r.booking_id and b.client_phone = v_phone;
  delete from auth.users u where '+' || u.phone = v_phone and not exists (select 1 from public.staff_accounts a where a.user_id = u.id);
  return private.zapomnij_wizyty(array(select id from public.bookings where client_phone = v_phone));
end $$;

revoke execute on function public.staff_mark_reminded(text,boolean) from public, anon;
grant execute on function public.staff_mark_reminded(text,boolean) to authenticated;
