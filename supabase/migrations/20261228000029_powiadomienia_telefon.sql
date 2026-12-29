-- Powiadomienia na telefon fryzjera (web push) i dzwoneczek w panelu.
-- Każda wiadomość do personelu z tabeli notifications staje się sprawą. Sprawa trafia do dzwoneczka
-- i na urządzenia osób, których dotyczy: fryzjer dostaje swoje, administrator wszystkie.
-- Sprawy nie kopiują danych klienta, tylko wskazują wizytę albo prośbę o telefon.

create table public.staff_events (
  id uuid primary key default gen_random_uuid(),
  staff_id text not null references public.staff(id) on delete cascade,
  kind text not null check (kind in ('received','changed','cancelled','request_yes','request_no','callback')),
  booking_id uuid references public.bookings(id) on delete cascade,
  callback_id uuid references public.callbacks(id) on delete cascade,
  revision int not null default 1,
  read_by uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  check ((booking_id is null) <> (callback_id is null))
);
create index staff_events_created on public.staff_events (created_at desc);
create index staff_events_booking on public.staff_events (booking_id);
create index staff_events_callback on public.staff_events (callback_id);
create index staff_events_staff on public.staff_events (staff_id);

-- Jedno urządzenie to jeden wiersz. Adres nadaje przeglądarka.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);

create table public.push_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  quiet boolean not null default false,
  quiet_from time not null default '21:00',
  quiet_to time not null default '08:00',
  hide_details boolean not null default false,
  check (quiet_from <> quiet_to)
);

-- Kolejka wysyłki. Wiersz bez sprawy to powiadomienie próbne.
create table public.push_outbox (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.staff_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  held boolean not null default false, -- przyszło w czasie ciszy
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  attempts int not null default 0,
  sent_to uuid[] not null default '{}',
  last_error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  unique (event_id, user_id)
);
create index push_outbox_open on public.push_outbox (created_at) where status in ('queued','sending');
create index push_outbox_user on public.push_outbox (user_id);

-- Para kluczy, którą salon przedstawia się usługom powiadomień. Tworzy ją funkcja wyslij-push przy pierwszym uruchomieniu.
create table private.push_keys (id boolean primary key default true check (id), public_key text not null, private_key text not null);

alter table public.staff_events enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_settings enable row level security;
alter table public.push_outbox enable row level security;
alter table private.push_keys enable row level security;
revoke all on public.staff_events, public.push_subscriptions, public.push_settings, public.push_outbox from anon, authenticated;

-- ===== POMOCNICZE =====
create function private.push_cisza(p_user uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce((select s.quiet and case when s.quiet_from < s.quiet_to then t.t >= s.quiet_from and t.t < s.quiet_to
      else t.t >= s.quiet_from or t.t < s.quiet_to end
    from public.push_settings s, (select (now() at time zone 'Europe/Warsaw')::time t) t where s.user_id = p_user), false) $$;

-- Sprawa jest nowa, dopóki ta osoba jej nie otworzyła i nikt jej nie załatwił.
create function private.event_open(e public.staff_events, p_user uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select not (p_user = any(e.read_by)) and (e.callback_id is not null or exists (select 1 from public.bookings b where b.id = e.booking_id
     and b.starts_at > now() and (e.kind not in ('received','changed') or (b.status = 'pending' and b.revision = e.revision)))) $$;

create function private.event_json(e public.staff_events) returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('id', e.id, 'kind', e.kind, 'staffId', e.staff_id, 'staffName', (select name from public.staff where id = e.staff_id),
     'bookingId', e.booking_id, 'callbackId', e.callback_id, 'created', to_char(e.created_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD HH24:MI'),
     'clientName', coalesce(b.client_name, c.client_name), 'clientPhone', coalesce(b.client_phone, c.client_phone, ''),
     'serviceName', coalesce(b.service_name, s.name), 'note', coalesce(b.note, c.note, ''),
     'date', to_char(b.starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD'), 'time', to_char(b.starts_at at time zone 'Europe/Warsaw', 'HH24:MI'))
   from (select 1) x left join public.bookings b on b.id = e.booking_id left join public.callbacks c on c.id = e.callback_id
     left join public.services s on s.id = c.service_id $$;

-- ===== NOWA SPRAWA =====
create function private.notifications_event() returns trigger language plpgsql security definer set search_path = '' as
$$ declare e public.staff_events; v_staff text;
begin
  if new.recipient <> 'staff' then return null; end if;
  v_staff := coalesce((select staff_id from public.bookings where id = new.booking_id), (select staff_id from public.callbacks where id = new.callback_id));
  insert into public.staff_events (staff_id, kind, booking_id, callback_id, revision)
    values (v_staff, new.kind, new.booking_id, new.callback_id, new.revision) returning * into e;
  insert into public.push_outbox (event_id, user_id, held)
    select e.id, a.user_id, private.push_cisza(a.user_id) from public.staff_accounts a
    where (a.is_admin or a.staff_id = v_staff) and exists (select 1 from public.push_subscriptions p where p.user_id = a.user_id);
  return null;
exception when others then
  -- Kłopot z powiadomieniem nie może zablokować rezerwacji klienta.
  raise warning 'Powiadomienie na telefon: %', sqlerrm;
  return null;
end $$;
create trigger notifications_event after insert on public.notifications for each row execute function private.notifications_event();

-- ===== PANEL =====
create function public.staff_alerts() returns jsonb language plpgsql stable security definer set search_path = '' as
$$ declare v_user uuid := auth.uid();
begin
  perform private.require_manage(private.my_staff_id());
  return jsonb_build_object(
    'events', (select coalesce(jsonb_agg(private.event_json(e) || jsonb_build_object('open', private.event_open(e, v_user)) order by e.created_at desc), '[]')
       from (select * from public.staff_events where private.can_manage(staff_id) and created_at > now() - interval '30 days' order by created_at desc limit 200) x
       join public.staff_events e on e.id = x.id),
    'settings', (select jsonb_build_object('quiet', coalesce(s.quiet, false), 'from', to_char(coalesce(s.quiet_from, '21:00'), 'HH24:MI'),
       'to', to_char(coalesce(s.quiet_to, '08:00'), 'HH24:MI'), 'hide', coalesce(s.hide_details, false))
       from (select 1) x left join public.push_settings s on s.user_id = v_user),
    'key', (select public_key from private.push_keys));
end $$;

-- Bez listy oznacza wszystkie jako przeczytane.
create function public.staff_read_alerts(p_ids uuid[]) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  update public.staff_events set read_by = read_by || auth.uid()
    where (p_ids is null or id = any(p_ids)) and private.can_manage(staff_id) and not (auth.uid() = any(read_by));
end $$;

create function public.staff_save_push(p_endpoint text, p_p256dh text, p_auth text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  -- Serwer wysyła pod ten adres, więc wpuszczamy tylko usługi powiadomień Google, Mozilli, Apple i Microsoftu.
  if p_endpoint is null or p_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/' then
    raise exception 'Ta przeglądarka nie obsługuje powiadomień. Otwórz panel w Chrome.'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- Najwyżej 10 urządzeń na osobę, najstarsze odpadają.
  delete from public.push_subscriptions where id in (select id from public.push_subscriptions where user_id = auth.uid() and endpoint <> p_endpoint
    order by created_at desc offset 9);
exception when check_violation or not_null_violation then
  raise exception 'Nie udało się włączyć powiadomień. Odśwież stronę i spróbuj ponownie.';
end $$;

create function public.staff_delete_push(p_endpoint text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;

create function public.staff_push_settings(p_quiet boolean, p_from time, p_to time, p_hide boolean) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  if p_quiet is null or p_hide is null or p_from is null or p_to is null then raise exception 'Wpisz obie godziny ciszy.'; end if;
  if p_from = p_to then raise exception 'Początek i koniec ciszy muszą być różne.'; end if;
  insert into public.push_settings (user_id, quiet, quiet_from, quiet_to, hide_details) values (auth.uid(), p_quiet, p_from, p_to, p_hide)
    on conflict (user_id) do update set quiet = excluded.quiet, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, hide_details = excluded.hide_details;
end $$;

create function public.staff_test_push() returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  if not exists (select 1 from public.push_subscriptions where user_id = auth.uid()) then raise exception 'Najpierw włącz powiadomienia.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('push:' || auth.uid(), 0));
  if exists (select 1 from public.push_outbox where user_id = auth.uid() and event_id is null and created_at > now() - interval '10 seconds') then
    raise exception 'Próbne powiadomienie jest już w drodze. Odczekaj chwilę.'; end if;
  insert into public.push_outbox (user_id) values (auth.uid());
end $$;

-- ===== WYSYŁKA (tylko serwer) =====
create function private.push_gotowe(o public.push_outbox) returns boolean language sql stable security definer set search_path = '' as
$$ select ((o.status = 'queued' and (o.claimed_at is null or o.claimed_at < now() - make_interval(mins => o.attempts * o.attempts)))
      or (o.status = 'sending' and o.claimed_at < now() - interval '5 minutes'))
    and (o.event_id is null or not private.push_cisza(o.user_id)) $$;

-- Czy jest co wysłać. Zadanie co minutę budzi funkcję tylko wtedy.
create function private.push_czeka() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.push_outbox o where o.status in ('queued','sending') and private.push_gotowe(o)) $$;

create function public.push_keys(p_public text default null, p_private text default null) returns jsonb language plpgsql security definer set search_path = '' as
$$ begin
  if p_public is not null and p_private is not null then
    insert into private.push_keys (public_key, private_key) values (p_public, p_private) on conflict do nothing; end if;
  return (select jsonb_build_object('publicKey', public_key, 'privateKey', private_key) from private.push_keys);
end $$;

create function public.claim_push(p_limit int default 100) returns jsonb language plpgsql security definer set search_path = '' as
$$ declare v jsonb;
begin
  delete from public.staff_events where created_at < now() - interval '30 days';
  delete from public.push_outbox where created_at < now() - interval '30 days';
  -- Załatwione, przeczytane i starsze niż doba sprawy nie dzwonią. Zostają w dzwoneczku.
  update public.push_outbox o set status = 'skipped' where o.status in ('queued','sending') and (o.created_at < now() - interval '1 day'
    or not exists (select 1 from public.push_subscriptions p where p.user_id = o.user_id)
    or not exists (select 1 from public.staff_accounts a where a.user_id = o.user_id and (o.event_id is null or a.is_admin
      or a.staff_id = (select e.staff_id from public.staff_events e where e.id = o.event_id)))
    or (o.event_id is not null and not (select private.event_open(e, o.user_id) from public.staff_events e where e.id = o.event_id)));
  update public.push_outbox set status = 'failed' where status = 'sending' and attempts >= 5 and claimed_at < now() - interval '5 minutes';
  with picked as (
    select o.id from public.push_outbox o where o.status in ('queued','sending') and private.push_gotowe(o)
    order by o.created_at limit p_limit for update skip locked
  ), taken as (
    update public.push_outbox o set status = 'sending', attempts = attempts + 1, claimed_at = now() from picked where o.id = picked.id returning o.*
  ), marked as (
    -- Kilka spraw z czasu ciszy łączymy w jedno podsumowanie.
    select t.*, case when t.held and count(*) filter (where t.held) over (partition by t.user_id) > 1 then 'razem' else t.id::text end as grupa from taken t
  ), messages as (
    select m.user_id, m.grupa, array_agg(m.id) ids, array_agg(m.event_id) events from marked m group by m.user_id, m.grupa
  )
  select coalesce(jsonb_agg(jsonb_build_object('ids', m.ids, 'summary', m.grupa = 'razem',
      'hide', coalesce((select hide_details from public.push_settings s where s.user_id = m.user_id), false),
      'events', (select coalesce(jsonb_agg(private.event_json(e) || jsonb_build_object('other', e.staff_id <> a.staff_id) order by e.created_at), '[]')
         from public.staff_events e join public.staff_accounts a on a.user_id = m.user_id where e.id = any(m.events)),
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'endpoint', p.endpoint, 'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth))), '[]')
         from public.push_subscriptions p where p.user_id = m.user_id
           and exists (select 1 from marked d where d.id = any(m.ids) and not (p.id = any(d.sent_to)))))), '[]')
    into v from messages m;
  return v;
end $$;

-- p_error oznacza, że choć jedno urządzenie trzeba spróbować jeszcze raz. Te z p_sent nie dostaną wiadomości ponownie.
create function public.finish_push(p_ids uuid[], p_sent uuid[], p_gone uuid[], p_error text) returns void language sql security definer set search_path = '' as
$$ delete from public.push_subscriptions where id = any(p_gone);
   update public.push_outbox set sent_to = sent_to || p_sent, last_error = left(p_error, 300),
     status = case when p_error is null then case when cardinality(sent_to || p_sent) > 0 then 'sent' else 'skipped' end
       when attempts >= 5 then 'failed' else 'queued' end
   where id = any(p_ids) and status = 'sending' $$;

revoke execute on function private.push_cisza(uuid), private.event_open(public.staff_events,uuid), private.event_json(public.staff_events),
  private.notifications_event(), private.push_gotowe(public.push_outbox), private.push_czeka(),
  public.staff_alerts(), public.staff_read_alerts(uuid[]), public.staff_save_push(text,text,text), public.staff_delete_push(text),
  public.staff_push_settings(boolean,time,time,boolean), public.staff_test_push(),
  public.push_keys(text,text), public.claim_push(int), public.finish_push(uuid[],uuid[],uuid[],text) from public, anon, authenticated;
grant execute on function public.staff_alerts(), public.staff_read_alerts(uuid[]), public.staff_save_push(text,text,text), public.staff_delete_push(text),
  public.staff_push_settings(boolean,time,time,boolean), public.staff_test_push() to authenticated;
grant execute on function public.push_keys(text,text), public.claim_push(int), public.finish_push(uuid[],uuid[],uuid[],text) to service_role;
