-- Szczelniejsze limity zapisów, powiadomienia bez luk i usuwanie danych osobowych.

-- ===== LIMITY ZAPISÓW ONLINE =====
-- Osobny wyzwalacz, więc działa niezależnie od tego, która funkcja dodaje wizytę.
-- Blokada sprawia, że wiele zapytań wysłanych naraz liczy się po kolei.
create function private.bookings_limits() returns trigger language plpgsql security definer set search_path = '' as
$$ declare v_ip inet; v_key text; v_hour int; v_day int;
begin
  if new.source <> 'client' then return new; end if;
  if new.client_email is not null then
    perform pg_advisory_xact_lock(hashtextextended('email:' || new.client_email, 0));
    if (select count(*) from public.bookings where client_email = new.client_email and status in ('pending','confirmed') and starts_at > now()) >= 5 then
      raise exception 'Na ten adres e-mail jest już 5 zaplanowanych wizyt. Zadzwoń do salonu, aby dodać kolejną.'; end if;
  end if;
  begin
    v_ip := (nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip')::inet;
  exception when others then v_ip := null;
  end;
  if v_ip is null then return new; end if;
  -- W IPv6 jedno łącze ma całą sieć /64, więc liczymy ją jako jeden adres.
  if family(v_ip) = 6 then v_ip := network(set_masklen(v_ip, 64)); end if;
  v_key := 'siec:' || md5(v_ip::text);
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  select count(*) filter (where at > now() - interval '1 hour'), count(*) into v_hour, v_day
    from private.rate_events where key = v_key and at > now() - interval '1 day';
  if v_hour >= 10 or v_day >= 25 then
    raise exception 'Za dużo prób w krótkim czasie. Spróbuj później albo zadzwoń do salonu.'; end if;
  insert into private.rate_events (key) values (v_key);
  return new;
end $$;
create trigger bookings_limits before insert on public.bookings
  for each row execute function private.bookings_limits();
create index bookings_email on public.bookings (client_email) where client_email is not null;

-- ===== POWIADOMIENIA =====
-- Gdy osoba nie ma konta z adresem e-mail, wiadomość o jej wizycie dostaje administrator. Wcześniej przepadała.
create function private.staff_emails(p_staff text) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(
    (select jsonb_agg(distinct notify_email) from public.staff_accounts where staff_id = p_staff and notify_email is not null),
    (select jsonb_agg(distinct notify_email) from public.staff_accounts where is_admin and notify_email is not null), '[]') $$;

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
      'to', case when t.recipient = 'client' then jsonb_build_array(b.client_email) else private.staff_emails(b.staff_id) end)), '[]')
    into v from taken t join public.bookings b on b.id = t.booking_id;
  return v;
end $$;

-- ===== DANE OSOBOWE (RODO) =====
-- Tyle miesięcy po ostatniej wizycie trzymamy dane klienta. Ta sama liczba musi być w polityce prywatności (strona/salon.mjs, okresDanych).
alter table public.settings add column retention_months int not null default 12 check (retention_months between 1 and 120);

-- Wizyta zostaje w historii salonu, ale nie da się z niej odczytać, czyja była.
create function private.zapomnij_wizyty(p_ids uuid[]) returns int language plpgsql security definer set search_path = '' as
$$ declare v int;
begin
  update public.bookings set client_name = 'Dane usunięte', client_phone = null, client_email = null, note = '',
      marketing_consent_at = null, manage_token = gen_random_uuid()
    where id = any(p_ids);
  get diagnostics v = row_count;
  return v;
end $$;

create function private.usun_stare_dane() returns int language plpgsql security definer set search_path = '' as
$$ declare v_od timestamptz := now() - make_interval(months => (select retention_months from public.settings)); v int;
begin
  -- Liczy się ostatnia wizyta osoby. Kto zgodził się na zaproszenia, zostaje do wycofania zgody.
  v := private.zapomnij_wizyty(array(select b.id from public.bookings b
    where b.starts_at < v_od and (b.client_phone is not null or b.client_name <> 'Dane usunięte') and b.marketing_consent_at is null
      and not exists (select 1 from public.bookings n where n.client_phone = b.client_phone and (n.starts_at >= v_od or n.marketing_consent_at is not null))));
  delete from public.client_notes c where c.updated_at < v_od and not exists (select 1 from public.bookings b where b.client_phone = c.phone);
  delete from public.notifications where created_at < now() - interval '90 days';
  delete from private.rate_events where at < now() - interval '1 day';
  return v;
end $$;

-- Prośba klienta o usunięcie danych. Nadchodzącą wizytę trzeba najpierw odwołać, żeby nikt nie został bez informacji.
create function public.admin_forget_client(p_phone text) returns int language plpgsql security definer set search_path = '' as
$$ declare v_phone text;
begin
  if not private.is_admin() then raise exception 'Dane klienta usuwa tylko administrator.' using errcode = '42501'; end if;
  v_phone := private.phone(p_phone);
  if exists (select 1 from public.bookings where client_phone = v_phone and status in ('pending','confirmed') and starts_at > now()) then
    raise exception 'Ten klient ma nadchodzącą wizytę. Najpierw ją odwołaj.'; end if;
  delete from public.client_notes where phone = v_phone;
  return private.zapomnij_wizyty(array(select id from public.bookings where client_phone = v_phone));
end $$;

create function public.staff_withdraw_consent(p_phone text) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_manage(private.my_staff_id());
  update public.bookings set marketing_consent_at = null where client_phone = private.phone(p_phone) and marketing_consent_at is not null;
end $$;

revoke execute on function private.bookings_limits(), private.staff_emails(text), private.zapomnij_wizyty(uuid[]), private.usun_stare_dane() from public, anon, authenticated;
revoke execute on function public.admin_forget_client(text), public.staff_withdraw_consent(text) from public, anon;
grant execute on function public.admin_forget_client(text), public.staff_withdraw_consent(text) to authenticated;
