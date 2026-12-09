-- FORGED run registrations, with a hard limit on spots.
-- Run this once in Supabase: SQL Editor > New query > paste > Run.
--
-- The website can only ask "is it open?" and "register me". It never learns how
-- many people have registered, and it can never read anyone's name or number:
-- only you can, in the Supabase dashboard (Table Editor > registrations).

create table if not exists public.registrations (
  id bigint generated always as identity primary key,
  event text not null,
  name text not null check (char_length(trim(name)) between 1 and 80),
  phone text not null check (phone ~ '^\+?[0-9]{10,13}$'),
  distance text check (distance in ('3K', '6K')),
  instagram text check (instagram ~ '^[a-z0-9._]{1,30}$'),
  created_at timestamptz not null default now(),
  unique (event, phone)
);

alter table public.registrations enable row level security;
-- No policies on purpose: the website can only use the two functions below.

-- Added 7 Dec: the Instagram ID (for tables made before then).
alter table public.registrations add column if not exists instagram text check (instagram ~ '^[a-z0-9._]{1,30}$');

-- Each event's limit and opening time.
create or replace function public.registration_rules(event_id text, out spots integer, out opens timestamptz)
language sql
immutable
as $$
  select case event_id when 'recovery-run-2026-12-20' then 55 end,
         case event_id when 'recovery-run-2026-12-20' then timestamptz '2026-12-10 12:00:00+05:30' end;
$$;

-- 'not_open', 'open' or 'closed'. Never the count.
create or replace function public.registration_status(event_id text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  rules record;
begin
  select * into rules from public.registration_rules(event_id);
  if rules.spots is null then return 'closed'; end if;
  if now() < rules.opens then return 'not_open'; end if;
  if (select count(*) from public.registrations where event = event_id) >= rules.spots then return 'closed'; end if;
  return 'open';
end;
$$;

-- One person, one registration: the same number (written as 98765 43210, +91 98765 43210
-- or 919876543210) or the same Instagram ID can only register once per run.
-- Indian numbers are kept in one form, +91 and 10 digits, so they always match.
create or replace function public.clean_phone(phone_number text)
returns text
language sql
immutable
as $$
  select case
    when d ~ '^[0-9]{10}$' then '+91' || d
    when d ~ '^0[0-9]{10}$' then '+91' || substr(d, 2)
    when d ~ '^91[0-9]{10}$' then '+' || d
    else '+' || d
  end
  from (select regexp_replace(coalesce(phone_number, ''), '[^0-9]', '', 'g') as d) x;
$$;

-- Tidy anyone already registered into the same form, then make the database itself
-- refuse a second sign-up with the same number or Instagram ID.
update public.registrations set phone = public.clean_phone(phone) where phone is distinct from public.clean_phone(phone);
create unique index if not exists registrations_one_instagram on public.registrations (event, instagram) where instagram is not null;

-- 'ok', 'full', 'duplicate', 'duplicate_instagram', 'not_open' or 'invalid'. Registrations
-- are taken one at a time, so the last spot can't go to two people at once.
drop function if exists public.register_for(text, text, text, text);
create or replace function public.register_for(event_id text, full_name text, phone_number text, run_distance text, insta text)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  rules record;
  clean text;
  handle text;
begin
  select * into rules from public.registration_rules(event_id);
  if rules.spots is null then return 'full'; end if;
  if now() < rules.opens then return 'not_open'; end if;
  clean := public.clean_phone(phone_number);
  handle := lower(regexp_replace(trim(coalesce(insta, '')), '^@', ''));
  if clean !~ '^\+[0-9]{10,13}$' or char_length(trim(coalesce(full_name, ''))) not between 1 and 80
     or coalesce(run_distance, '') not in ('3K', '6K') or handle !~ '^[a-z0-9._]{1,30}$' then
    return 'invalid';
  end if;
  perform pg_advisory_xact_lock(hashtext('register:' || event_id));
  if exists (select 1 from public.registrations where event = event_id and phone = clean) then return 'duplicate'; end if;
  if exists (select 1 from public.registrations where event = event_id and instagram = handle) then return 'duplicate_instagram'; end if;
  if (select count(*) from public.registrations where event = event_id) >= rules.spots then return 'full'; end if;
  insert into public.registrations (event, name, phone, distance, instagram)
    values (event_id, trim(full_name), clean, run_distance, handle);
  return 'ok';
end;
$$;

revoke all on function public.registration_status(text) from public;
revoke all on function public.register_for(text, text, text, text, text) from public;
grant execute on function public.registration_status(text) to anon, authenticated;
grant execute on function public.register_for(text, text, text, text, text) to anon, authenticated;

-- To see who's registered: Table Editor > registrations, or run:
-- select row_number() over (order by id) as n, name, phone, instagram, distance, created_at
-- from public.registrations where event = 'recovery-run-2026-12-20' order by id;

-- Private export for the FORGED registrations Google Sheet. Replace EXPORT_PASSWORD
-- with the same password the sheet's script uses (it is never stored in this repo).
drop function if exists public.registration_export(text, text);
create or replace function public.registration_export(token text, event_id text default 'recovery-run-2026-12-20')
returns table (n bigint, submitted_at timestamptz, name text, phone text, instagram text, distance text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if token is distinct from 'EXPORT_PASSWORD' then
    raise exception 'not allowed';
  end if;
  return query
    select row_number() over (order by r.id), r.created_at, r.name, r.phone, r.instagram, r.distance
    from public.registrations r
    where r.event = event_id
    order by r.id;
end;
$$;

revoke all on function public.registration_export(text, text) from public;
grant execute on function public.registration_export(text, text) to anon;
