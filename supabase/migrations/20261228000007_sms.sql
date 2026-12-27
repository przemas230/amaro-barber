-- SMS-y o wizytach. Domyślnie wyłączone, więc nic nie trafia do kolejki i nic nie kosztuje.
-- Włączenie: update settings set sms_enabled = true;
alter table public.settings add column sms_enabled boolean not null default false;

create function private.notify_sms(b public.bookings, p_kind text) returns void
language sql security definer set search_path = '' as
$$ insert into public.notifications (booking_id, kind, channel, recipient, revision)
   select b.id, p_kind, 'sms', 'client', b.revision
   where b.client_phone is not null and b.starts_at > now()
     and (select sms_enabled from public.settings)
     -- Kto podał e-mail, dostaje potwierdzenie e-mailem. Oszczędza to jeden SMS na wizytę.
     and (p_kind <> 'confirmed' or b.client_email is null)
   on conflict do nothing $$;

create function private.bookings_sms_after() returns trigger language plpgsql security definer set search_path = '' as
$$ begin
  if tg_op = 'INSERT' then
    -- Wizyta dodana przez fryzjera, na przykład po telefonie.
    if new.status = 'confirmed' then perform private.notify_sms(new, 'confirmed'); end if;
  elsif new.status = 'cancelled' and old.status in ('pending','confirmed') then
    if new.cancelled_by is distinct from 'client' then perform private.notify_sms(new, 'cancelled'); end if;
  elsif new.status = 'confirmed' and old.status = 'pending' then
    perform private.notify_sms(new, 'confirmed');
  elsif new.status in ('pending','confirmed') and new.starts_at is distinct from old.starts_at then
    perform private.notify_sms(new, 'changed');
  end if;
  return null;
end $$;
create trigger bookings_sms_after after insert or update on public.bookings
  for each row execute function private.bookings_sms_after();

create function private.reminder_hours() returns boolean language sql stable set search_path = '' as
$$ select (now() at time zone 'Europe/Warsaw')::time between '09:00' and '20:00' $$;

create function public.claim_sms(p_limit int default 20) returns jsonb language plpgsql security definer set search_path = '' as
$$ declare v jsonb;
begin
  if not (select sms_enabled from public.settings) then return '[]'; end if;
  -- Przypomnienie dobę przed wizytą, ale tylko między 9:00 a 20:00.
  if private.reminder_hours() then
    insert into public.notifications (booking_id, kind, channel, recipient, revision)
      select id, 'reminder', 'sms', 'client', revision from public.bookings
      where status = 'confirmed' and client_phone is not null and created_at < now() - interval '3 hours'
        and starts_at between now() + interval '2 hours' and now() + interval '24 hours'
      on conflict do nothing;
  end if;
  update public.notifications n set status = 'skipped' from public.bookings b
    where b.id = n.booking_id and n.channel = 'sms' and n.status in ('queued','sending')
      and (b.starts_at < now() or n.revision < b.revision or n.created_at < now() - interval '1 day'
        or (b.status <> 'confirmed' and n.kind in ('confirmed','reminder')) or (b.status = 'cancelled' and n.kind <> 'cancelled'));
  update public.notifications set status = 'failed'
    where channel = 'sms' and status = 'sending' and attempts >= 5 and claimed_at < now() - interval '10 minutes';
  with picked as (
    select id from public.notifications where channel = 'sms'
      and ((status = 'queued' and (claimed_at is null or claimed_at < now() - make_interval(mins => attempts * attempts)))
        or (status = 'sending' and claimed_at < now() - interval '10 minutes'))
    order by created_at limit p_limit for update skip locked
  ), taken as (
    update public.notifications n set status = 'sending', attempts = attempts + 1, claimed_at = now()
      from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('notificationId', t.id, 'kind', t.kind, 'phone', b.client_phone, 'serviceName', b.service_name,
      'date', to_char(b.starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'),
      'time', to_char(b.starts_at at time zone 'Europe/Warsaw', 'HH24:MI'))), '[]')
    into v from taken t join public.bookings b on b.id = t.booking_id;
  return v;
end $$;

revoke execute on function public.claim_sms(int), private.notify_sms(public.bookings,text), private.bookings_sms_after(), private.reminder_hours()
  from public, anon, authenticated;
grant execute on function public.claim_sms(int) to service_role;
