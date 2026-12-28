-- Fryzjerzy mogą zmieniać nawzajem swoje profile: godziny, urlopy, wygląd i cennik. Przydaje się, gdy ktoś jest nieobecny.
-- Wizyty, klienci i notatki zostają widoczne tylko dla danej osoby i administratora (private.can_manage).

create function private.require_profile(p_staff text) returns void language plpgsql stable security definer set search_path = '' as
$$ begin
  if private.my_staff_id() is null or not exists (select 1 from public.staff where id = p_staff) then
    raise exception 'Brak uprawnień do tego profilu.' using errcode = '42501'; end if;
end $$;
revoke execute on function private.require_profile(text) from public, anon, authenticated;

create or replace function public.staff_save_profile(p_staff text, p_data jsonb) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_profile(p_staff);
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

create or replace function public.staff_save_service(p_id bigint, p_staff text, p_name text, p_desc text, p_duration int, p_freq int, p_price_from numeric, p_price_to numeric)
returns bigint language plpgsql security definer set search_path = '' as
$$ declare v_id bigint;
begin
  if p_id is null then
    perform private.require_profile(p_staff);
    insert into public.services (staff_id, category, name, description, duration_min, freq_weeks, price_from, price_to)
      values (p_staff, p_staff, trim(p_name), trim(coalesce(p_desc,'')), p_duration, p_freq, p_price_from, coalesce(p_price_to, p_price_from)) returning id into v_id;
  else
    perform private.require_profile((select staff_id from public.services where id = p_id));
    update public.services set duration_min = p_duration, freq_weeks = p_freq, price_from = p_price_from, price_to = coalesce(p_price_to, p_price_from)
      where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.staff_delete_service(p_id bigint) returns void language plpgsql security definer set search_path = '' as
$$ begin
  perform private.require_profile((select staff_id from public.services where id = p_id));
  update public.services set active = false where id = p_id;
end $$;
