-- Волгарь-авто: whole database for a NEW Supabase project. Generated from supabase/migrations + production-setup.sql.
-- Paste into Supabase → SQL Editor → Run, AFTER creating the owner user in Authentication → Users.
-- Regenerate: scripts/build-sql-bundle.ps1. Do not run it twice on the same project.

-- >>> 20261215000100_core_schema.sql
-- =====================================================================
-- Core schema: studios, members, services, resources (bays), schedule,
-- bookings with a DB-level overlap guarantee, gallery.
-- Works on Supabase PostgreSQL 15+ and on the local PGlite backend.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists btree_gist with schema extensions;

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------
-- Private settings (never exposed through the API)
-- ---------------------------------------------------------------------
create table if not exists private.settings (
  key   text primary key,
  value text not null
);

insert into private.settings(key, value)
values ('manage_token_secret', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- Studios (tenants)
-- ---------------------------------------------------------------------
create table public.studios (
  id                       uuid primary key default gen_random_uuid(),
  slug                     text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name                     text not null check (char_length(name) between 1 and 120),
  timezone                 text not null default 'Europe/Moscow',
  phone                    text,
  email                    text,
  address                  text,
  map_url                  text,
  messenger_url            text,
  -- Editable marketing content: hero, steps, advantages, about, seo.
  content                  jsonb not null default '{}'::jsonb,
  slot_step_min            int  not null default 30  check (slot_step_min between 5 and 240),
  min_lead_min             int  not null default 60  check (min_lead_min between 0 and 10080),
  horizon_days             int  not null default 30  check (horizon_days between 1 and 365),
  client_cancel_min_hours  int  not null default 3   check (client_cancel_min_hours between 0 and 168),
  is_demo                  boolean not null default false,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create or replace function private.validate_studio_tz()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform now() at time zone new.timezone;   -- raises on unknown IANA zone
  new.updated_at := now();
  return new;
end $$;

create trigger studios_validate_tz before insert or update on public.studios
for each row execute function private.validate_studio_tz();

-- ---------------------------------------------------------------------
-- Membership: who may manage a studio
-- ---------------------------------------------------------------------
create table public.studio_members (
  studio_id  uuid not null references public.studios(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'owner' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (studio_id, user_id)
);
create index studio_members_user_idx on public.studio_members(user_id);

-- ---------------------------------------------------------------------
-- Services
--   duration_min  -> intraday job, must finish inside one working interval
--   duration_days -> multi-day job: starts at the day's opening time and
--                    HOLDS the bay continuously (nights included) until the
--                    closing time of the N-th working day.
-- ---------------------------------------------------------------------
create table public.services (
  id             uuid primary key default gen_random_uuid(),
  studio_id      uuid not null references public.studios(id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 120),
  summary        text check (char_length(summary) <= 300),
  description    text check (char_length(description) <= 3000),
  duration_min   int  check (duration_min between 10 and 1440),
  duration_days  int  check (duration_days between 1 and 30),
  buffer_min     int  not null default 0 check (buffer_min between 0 and 240),
  price_from     numeric(12,2) check (price_from >= 0),
  price_note     text check (char_length(price_note) <= 120),
  is_active      boolean not null default true,
  sort           int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint services_one_duration check ((duration_min is null) <> (duration_days is null)),
  unique (id, studio_id)
);
create index services_studio_idx on public.services(studio_id, sort);

-- ---------------------------------------------------------------------
-- Resources (bays / boxes) and service compatibility
-- ---------------------------------------------------------------------
create table public.resources (
  id         uuid primary key default gen_random_uuid(),
  studio_id  uuid not null references public.studios(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  is_active  boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, studio_id)
);

create table public.service_resources (
  studio_id   uuid not null,
  service_id  uuid not null,
  resource_id uuid not null,
  primary key (service_id, resource_id),
  foreign key (service_id, studio_id)  references public.services(id, studio_id)  on delete cascade,
  foreign key (resource_id, studio_id) references public.resources(id, studio_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- Weekly schedule (local wall time in the studio timezone).
-- Several rows per weekday = several intervals; gaps are breaks.
-- ---------------------------------------------------------------------
create table public.working_hours (
  id         uuid primary key default gen_random_uuid(),
  studio_id  uuid not null references public.studios(id) on delete cascade,
  weekday    smallint not null check (weekday between 1 and 7),   -- ISO: 1 = Monday
  starts     time not null,
  ends       time not null,
  check (starts < ends)
);
create index working_hours_studio_idx on public.working_hours(studio_id, weekday);

-- Date exceptions. If ANY row exists for a date, it fully replaces the
-- weekly schedule for that date. is_closed = true means a day off.
create table public.schedule_exceptions (
  id         uuid primary key default gen_random_uuid(),
  studio_id  uuid not null references public.studios(id) on delete cascade,
  day        date not null,
  is_closed  boolean not null default false,
  starts     time,
  ends       time,
  note       text check (char_length(note) <= 200),
  check (is_closed or (starts is not null and ends is not null and starts < ends))
);
create index schedule_exceptions_idx on public.schedule_exceptions(studio_id, day);

-- ---------------------------------------------------------------------
-- Bookings
-- Statuses that BLOCK a bay: confirmed, in_progress.
-- blocked_until = ends_at + service buffer (snapshot at booking time).
-- The exclusion constraint is the real guarantee against double booking,
-- independent of any frontend or slot-listing check.
-- ---------------------------------------------------------------------
create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  studio_id        uuid not null references public.studios(id) on delete cascade,
  service_id       uuid not null,
  resource_id      uuid not null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  blocked_until    timestamptz not null,
  status           text not null default 'confirmed'
                   check (status in ('confirmed', 'in_progress', 'completed', 'cancelled', 'no_show')),
  source           text not null check (source in ('online', 'owner')),
  customer_name    text not null check (char_length(customer_name) between 2 and 80),
  customer_phone   text not null check (customer_phone ~ '^\+?[0-9]{10,15}$'),
  car              text check (char_length(car) <= 120),
  comment          text check (char_length(comment) <= 1000),
  service_title    text not null,          -- snapshot
  price_from       numeric(12,2),          -- snapshot
  consent_at       timestamptz,
  idempotency_key  uuid not null,
  request_hash     text not null,
  cancelled_by     text check (cancelled_by in ('client', 'owner')),
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (starts_at < ends_at and ends_at <= blocked_until),
  unique (studio_id, idempotency_key),
  foreign key (service_id, studio_id)  references public.services(id, studio_id),
  foreign key (resource_id, studio_id) references public.resources(id, studio_id),
  constraint bookings_no_overlap exclude using gist (
    resource_id with =,
    tstzrange(starts_at, blocked_until, '[)') with &&
  ) where (status in ('confirmed', 'in_progress'))
);
create index bookings_studio_time_idx on public.bookings(studio_id, starts_at);

-- ---------------------------------------------------------------------
-- Gallery: stable ids; image replacement keeps id, caption and order.
-- image_path is a Storage object path "<studio_id>/<file>".
-- ---------------------------------------------------------------------
create table public.gallery_items (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios(id) on delete cascade,
  image_path  text not null,
  caption     text check (char_length(caption) <= 200),
  alt         text check (char_length(alt) <= 200),
  sort        int not null default 0,
  version     int not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (image_path like studio_id::text || '/%')
);
create index gallery_items_studio_idx on public.gallery_items(studio_id, sort);

-- >>> 20261215000200_booking_engine.sql
-- =====================================================================
-- Booking engine. All time math is done in the studio's IANA timezone,
-- all instants are stored as timestamptz (UTC).
-- Security definer functions use an empty search_path and qualify names.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Errors are raised as 'CODE: human message' so the client can map them.
-- ---------------------------------------------------------------------

create or replace function private.blocking_statuses()
returns text[] language sql immutable as $$ select array['confirmed','in_progress'] $$;

-- Working intervals of one local date, as UTC instants.
-- Local wall times that do not exist (DST gap) are resolved by PostgreSQL
-- forward; ambiguous ones (DST fold) resolve to one instant. Slots are then
-- generated in absolute time; during a fold two slots may share a wall-clock
-- label, so slot lists also return utc_offset_min for disambiguation.
create or replace function private.day_intervals(p_studio uuid, p_day date)
returns table(starts_at timestamptz, ends_at timestamptz)
language sql stable set search_path = '' as $$
  with s as (select st.timezone as tz from public.studios st where st.id = p_studio),
       ex as (select e.* from public.schedule_exceptions e where e.studio_id = p_studio and e.day = p_day)
  select (p_day + e.starts) at time zone s.tz, (p_day + e.ends) at time zone s.tz
    from ex e cross join s
   where not e.is_closed
     and not exists (select 1 from ex c where c.is_closed)
  union all
  select (p_day + w.starts) at time zone s.tz, (p_day + w.ends) at time zone s.tz
    from public.working_hours w cross join s
   where w.studio_id = p_studio
     and w.weekday = extract(isodow from p_day)::int
     and not exists (select 1 from ex)
  order by 1
$$;

-- Candidate start positions for a service on a local date (ignores occupancy).
create or replace function private.candidate_slots(p_service uuid, p_day date)
returns table(starts_at timestamptz, ends_at timestamptz, blocked_until timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  v_svc   public.services;
  v_step  interval;
  v_iv    record;
  v_s     timestamptz;
  v_d     date;
  v_n     int := 0;
  v_end   timestamptz;
  v_first timestamptz;
begin
  select * into v_svc from public.services where id = p_service;
  if not found then return; end if;
  select make_interval(mins => st.slot_step_min) into v_step from public.studios st where st.id = v_svc.studio_id;

  if v_svc.duration_min is not null then
    for v_iv in select * from private.day_intervals(v_svc.studio_id, p_day) loop
      v_s := v_iv.starts_at;
      while v_s + make_interval(mins => v_svc.duration_min) <= v_iv.ends_at loop
        starts_at := v_s;
        ends_at := v_s + make_interval(mins => v_svc.duration_min);
        blocked_until := ends_at + make_interval(mins => v_svc.buffer_min);
        return next;
        v_s := v_s + v_step;
      end loop;
    end loop;
    return;
  end if;

  -- Multi-day: start = first opening of p_day, end = last closing of the
  -- N-th working day (counting p_day). Nights/days off in between are held.
  select min(i.starts_at) into v_first from private.day_intervals(v_svc.studio_id, p_day) i;
  if v_first is null then return; end if;
  v_d := p_day;
  for k in 0..120 loop
    select max(i.ends_at) into v_end from private.day_intervals(v_svc.studio_id, v_d) i;
    if v_end is not null then
      v_n := v_n + 1;
      if v_n = v_svc.duration_days then
        starts_at := v_first;
        ends_at := v_end;
        blocked_until := v_end + make_interval(mins => v_svc.buffer_min);
        return next;
        return;
      end if;
    end if;
    v_d := v_d + 1;
  end loop;
end $$;

-- Number of compatible active bays free for [p_from, p_to).
create or replace function private.free_resources(p_service uuid, p_from timestamptz, p_to timestamptz, p_exclude uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select r.id
    from public.service_resources sr
    join public.resources r on r.id = sr.resource_id and r.is_active
   where sr.service_id = p_service
     and not exists (
       select 1 from public.bookings b
        where b.resource_id = r.id
          and b.status = any(private.blocking_statuses())
          and b.id is distinct from p_exclude
          and tstzrange(b.starts_at, b.blocked_until, '[)') && tstzrange(p_from, p_to, '[)'))
   order by r.sort, r.name
$$;

create or replace function private.studio_by_slug(p_slug text)
returns public.studios language plpgsql stable set search_path = '' as $$
declare v public.studios;
begin
  select * into v from public.studios where slug = p_slug;
  if not found then raise exception 'NOT_FOUND: studio' using errcode = 'P0002'; end if;
  return v;
end $$;

create or replace function private.local_today(p_studio public.studios)
returns date language sql stable as $$ select (now() at time zone p_studio.timezone)::date $$;

create or replace function private.normalize_phone(p text)
returns text language sql immutable as $$
  select case when p is null then null
              else (case when btrim(p) like '+%' then '+' else '' end) || regexp_replace(p, '\D', '', 'g') end
$$;

create or replace function private.manage_token(p_booking uuid)
returns text language sql stable set search_path = '' as $$
  select encode(extensions.hmac(p_booking::text, s.value, 'sha256'), 'hex')
    from private.settings s where s.key = 'manage_token_secret'
$$;

create or replace function private.is_member(p_studio uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.studio_members m
                  where m.studio_id = p_studio and m.user_id = (select auth.uid()))
$$;

create or replace function private.assert_member(p_studio uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'UNAUTHENTICATED: sign in required' using errcode = '28000';
  end if;
  if not private.is_member(p_studio) then
    raise exception 'FORBIDDEN: not a member of this studio' using errcode = '42501';
  end if;
end $$;

-- Public view of one booking (no other customers' data, ever).
create or replace function private.booking_view(p_id uuid, p_with_token boolean)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
           'id', b.id,
           'status', b.status,
           'service_title', b.service_title,
           'price_from', b.price_from,
           'starts_at', b.starts_at,
           'ends_at', b.ends_at,
           'local_start', to_char(b.starts_at at time zone st.timezone, 'YYYY-MM-DD"T"HH24:MI'),
           'local_end',   to_char(b.ends_at   at time zone st.timezone, 'YYYY-MM-DD"T"HH24:MI'),
           'timezone', st.timezone,
           'resource_name', r.name,
           'customer_name', b.customer_name,
           'car', b.car,
           'studio', jsonb_build_object('name', st.name, 'slug', st.slug, 'phone', st.phone,
                                        'address', st.address, 'map_url', st.map_url, 'is_demo', st.is_demo),
           'can_cancel', b.status = 'confirmed'
                         and b.starts_at - make_interval(hours => st.client_cancel_min_hours) > now(),
           'cancel_min_hours', st.client_cancel_min_hours,
           'manage_token', case when p_with_token then private.manage_token(b.id) end)
    from public.bookings b
    join public.studios st on st.id = b.studio_id
    join public.resources r on r.id = b.resource_id
   where b.id = p_id
$$;

-- ---------------------------------------------------------------------
-- Core insert used by both the public and the owner path.
-- Picks a bay inside the transaction; the exclusion constraint decides.
-- ---------------------------------------------------------------------
create or replace function private.insert_booking(
  p_studio uuid, p_service public.services, p_starts timestamptz, p_ends timestamptz,
  p_blocked timestamptz, p_resource uuid, p_name text, p_phone text, p_car text,
  p_comment text, p_key uuid, p_hash text, p_source text, p_consent timestamptz)
returns uuid language plpgsql volatile set search_path = '' as $$
declare
  v_id  uuid;
  v_res uuid;
  v_existing public.bookings;
begin
  -- Idempotency: same key -> same booking; same key + other payload -> error.
  select * into v_existing from public.bookings where studio_id = p_studio and idempotency_key = p_key;
  if found then
    if v_existing.request_hash <> p_hash then
      raise exception 'IDEMPOTENCY_MISMATCH: key reused with different data' using errcode = 'P0001';
    end if;
    return v_existing.id;
  end if;

  for v_res in
    select f from private.free_resources(p_service.id, p_starts, p_blocked) f
     where p_resource is null or f = p_resource
     order by (select count(*) from public.bookings b
                where b.resource_id = f and b.status = any(private.blocking_statuses())
                  and b.starts_at >= p_starts - interval '1 day' and b.starts_at < p_starts + interval '1 day')
  loop
    begin
      insert into public.bookings(studio_id, service_id, resource_id, starts_at, ends_at, blocked_until,
                                  status, source, customer_name, customer_phone, car, comment,
                                  service_title, price_from, consent_at, idempotency_key, request_hash, created_by)
      values (p_studio, p_service.id, v_res, p_starts, p_ends, p_blocked,
              'confirmed', p_source, p_name, p_phone, nullif(p_car, ''), nullif(p_comment, ''),
              p_service.title, p_service.price_from, p_consent, p_key, p_hash, (select auth.uid()))
      returning id into v_id;
      return v_id;
    exception
      when exclusion_violation then
        null; -- a concurrent transaction took this bay; try the next one
      when unique_violation then
        -- concurrent retry with the same idempotency key
        select * into v_existing from public.bookings where studio_id = p_studio and idempotency_key = p_key;
        if v_existing.request_hash <> p_hash then
          raise exception 'IDEMPOTENCY_MISMATCH: key reused with different data' using errcode = 'P0001';
        end if;
        return v_existing.id;
    end;
  end loop;

  raise exception 'SLOT_TAKEN: no free bay for this time' using errcode = 'P0001';
end $$;

-- =====================================================================
-- PUBLIC API (anon)
-- =====================================================================

create or replace function public.get_studio_public(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.studios;
begin
  v := private.studio_by_slug(p_slug);
  return jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'timezone', v.timezone,
    'phone', v.phone, 'email', v.email, 'address', v.address, 'map_url', v.map_url,
    'messenger_url', v.messenger_url, 'content', v.content, 'is_demo', v.is_demo,
    'horizon_days', v.horizon_days, 'client_cancel_min_hours', v.client_cancel_min_hours,
    'today', private.local_today(v),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'title', s.title, 'summary', s.summary, 'description', s.description,
               'duration_min', s.duration_min, 'duration_days', s.duration_days,
               'price_from', s.price_from, 'price_note', s.price_note) order by s.sort, s.title)
        from public.services s
       where s.studio_id = v.id and s.is_active
         and exists (select 1 from public.service_resources sr join public.resources r on r.id = sr.resource_id
                      where sr.service_id = s.id and r.is_active)), '[]'::jsonb),
    'gallery', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'image_path', g.image_path, 'caption', g.caption,
                                          'alt', g.alt, 'version', g.version) order by g.sort, g.created_at)
        from public.gallery_items g where g.studio_id = v.id), '[]'::jsonb),
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', w.weekday, 'starts', to_char(w.starts, 'HH24:MI'),
                                          'ends', to_char(w.ends, 'HH24:MI')) order by w.weekday, w.starts)
        from public.working_hours w where w.studio_id = v.id), '[]'::jsonb));
end $$;

-- Days in [p_from, p_to] that have at least one free slot for the service.
create or replace function public.get_available_days(p_slug text, p_service_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.studios;
  v_today date;
  v_d date;
  v_out jsonb := '[]'::jsonb;
  v_lead timestamptz;
begin
  v := private.studio_by_slug(p_slug);
  if not exists (select 1 from public.services where id = p_service_id and studio_id = v.id and is_active) then
    raise exception 'NOT_FOUND: service' using errcode = 'P0002';
  end if;
  v_today := private.local_today(v);
  v_lead := now() + make_interval(mins => v.min_lead_min);
  v_d := greatest(p_from, v_today);
  while v_d <= least(p_to, v_today + v.horizon_days) loop
    if exists (select 1 from private.candidate_slots(p_service_id, v_d) c
                where c.starts_at >= v_lead
                  and exists (select 1 from private.free_resources(p_service_id, c.starts_at, c.blocked_until))) then
      v_out := v_out || to_jsonb(v_d);
    end if;
    v_d := v_d + 1;
  end loop;
  return v_out;
end $$;

create or replace function public.get_available_slots(p_slug text, p_service_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.studios;
  v_today date;
begin
  v := private.studio_by_slug(p_slug);
  if not exists (select 1 from public.services where id = p_service_id and studio_id = v.id and is_active) then
    raise exception 'NOT_FOUND: service' using errcode = 'P0002';
  end if;
  v_today := private.local_today(v);
  if p_day < v_today or p_day > v_today + v.horizon_days then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'starts_at', c.starts_at, 'ends_at', c.ends_at,
             'local_time', to_char(c.starts_at at time zone v.timezone, 'HH24:MI'),
             'local_end', to_char(c.ends_at at time zone v.timezone, 'YYYY-MM-DD"T"HH24:MI'),
             'utc_offset_min', (extract(epoch from (c.starts_at at time zone v.timezone)
                                 - (c.starts_at at time zone 'UTC')) / 60)::int,
             'free', f.n) order by c.starts_at)
      from private.candidate_slots(p_service_id, p_day) c
      cross join lateral (select count(*) as n from private.free_resources(p_service_id, c.starts_at, c.blocked_until)) f
     where c.starts_at >= now() + make_interval(mins => v.min_lead_min)
       and f.n > 0), '[]'::jsonb);
end $$;

create or replace function public.create_booking(
  p_slug text, p_service_id uuid, p_starts_at timestamptz,
  p_name text, p_phone text, p_car text, p_comment text,
  p_consent boolean, p_idempotency_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v       public.studios;
  v_svc   public.services;
  v_slot  record;
  v_day   date;
  v_phone text := private.normalize_phone(p_phone);
  v_name  text := btrim(coalesce(p_name, ''));
  v_hash  text;
  v_id    uuid;
begin
  v := private.studio_by_slug(p_slug);
  if p_idempotency_key is null then
    raise exception 'VALIDATION: idempotency key required' using errcode = '22023';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'VALIDATION: name' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9]{10,15}$' then
    raise exception 'VALIDATION: phone' using errcode = '22023';
  end if;
  if coalesce(p_consent, false) is not true then
    raise exception 'VALIDATION: consent' using errcode = '22023';
  end if;
  if char_length(coalesce(p_car, '')) > 120 or char_length(coalesce(p_comment, '')) > 1000 then
    raise exception 'VALIDATION: text too long' using errcode = '22023';
  end if;

  v_hash := md5(concat_ws('|', p_service_id, extract(epoch from p_starts_at)::bigint, v_name, v_phone,
                          btrim(coalesce(p_car, '')), btrim(coalesce(p_comment, ''))));

  -- Idempotent replay first: a retry after a lost response must succeed even
  -- if the slot has meanwhile become "in the past" or unavailable.
  select id into v_id from public.bookings where studio_id = v.id and idempotency_key = p_idempotency_key;
  if found then
    if (select request_hash from public.bookings where id = v_id) <> v_hash then
      raise exception 'IDEMPOTENCY_MISMATCH: key reused with different data' using errcode = 'P0001';
    end if;
    return private.booking_view(v_id, true);
  end if;

  select * into v_svc from public.services where id = p_service_id and studio_id = v.id and is_active;
  if not found then raise exception 'NOT_FOUND: service' using errcode = 'P0002'; end if;

  -- Re-validate the slot on the server: must be a real candidate start.
  v_day := (p_starts_at at time zone v.timezone)::date;
  if p_starts_at < now() + make_interval(mins => v.min_lead_min)
     or v_day > private.local_today(v) + v.horizon_days then
    raise exception 'SLOT_UNAVAILABLE: time is outside the booking window' using errcode = 'P0001';
  end if;
  select * into v_slot from private.candidate_slots(v_svc.id, v_day) c where c.starts_at = p_starts_at;
  if not found then
    raise exception 'SLOT_UNAVAILABLE: not a valid start time' using errcode = 'P0001';
  end if;

  v_id := private.insert_booking(v.id, v_svc, v_slot.starts_at, v_slot.ends_at, v_slot.blocked_until, null,
                                 v_name, v_phone, btrim(coalesce(p_car, '')), btrim(coalesce(p_comment, '')),
                                 p_idempotency_key, v_hash, 'online', now());
  return private.booking_view(v_id, true);
end $$;

-- Client access to ONE booking requires id + HMAC token (not phone).
create or replace function public.get_booking(p_id uuid, p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or private.manage_token(p_id) is distinct from p_token then
    raise exception 'NOT_FOUND: booking' using errcode = 'P0002';
  end if;
  return private.booking_view(p_id, false);
end $$;

create or replace function public.cancel_booking(p_id uuid, p_token text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.bookings; v public.studios;
begin
  if p_token is null or private.manage_token(p_id) is distinct from p_token then
    raise exception 'NOT_FOUND: booking' using errcode = 'P0002';
  end if;
  select * into b from public.bookings where id = p_id for update;
  if b.status = 'cancelled' then return private.booking_view(p_id, false); end if;
  select * into v from public.studios where id = b.studio_id;
  if b.status <> 'confirmed' or b.starts_at - make_interval(hours => v.client_cancel_min_hours) <= now() then
    raise exception 'CANCEL_NOT_ALLOWED: too late to cancel online' using errcode = 'P0001';
  end if;
  update public.bookings set status = 'cancelled', cancelled_by = 'client', updated_at = now() where id = p_id;
  return private.booking_view(p_id, false);
end $$;

-- =====================================================================
-- OWNER API (authenticated + membership checked on every call)
-- =====================================================================

create or replace function public.my_studios()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name, 'role', m.role)
                            order by s.name), '[]'::jsonb)
    from public.studio_members m join public.studios s on s.id = m.studio_id
   where m.user_id = (select auth.uid())
$$;

create or replace function public.owner_bundle(p_studio_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.studios;
begin
  perform private.assert_member(p_studio_id);
  select * into v from public.studios where id = p_studio_id;
  return jsonb_build_object(
    'studio', to_jsonb(v),
    'today', private.local_today(v),
    'services', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object(
          'resource_ids', coalesce((select jsonb_agg(sr.resource_id) from public.service_resources sr where sr.service_id = s.id), '[]'::jsonb))
          order by s.sort, s.title) from public.services s where s.studio_id = v.id), '[]'::jsonb),
    'resources', coalesce((select jsonb_agg(to_jsonb(r) order by r.sort, r.name) from public.resources r where r.studio_id = v.id), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', w.weekday, 'starts', to_char(w.starts,'HH24:MI'), 'ends', to_char(w.ends,'HH24:MI'))
          order by w.weekday, w.starts) from public.working_hours w where w.studio_id = v.id), '[]'::jsonb),
    'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'day', e.day, 'is_closed', e.is_closed,
          'starts', to_char(e.starts,'HH24:MI'), 'ends', to_char(e.ends,'HH24:MI'), 'note', e.note) order by e.day, e.starts)
          from public.schedule_exceptions e where e.studio_id = v.id and e.day >= private.local_today(v) - 7), '[]'::jsonb),
    'gallery', coalesce((select jsonb_agg(to_jsonb(g) order by g.sort, g.created_at) from public.gallery_items g where g.studio_id = v.id), '[]'::jsonb));
end $$;

create or replace function public.owner_list_bookings(p_studio_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text;
begin
  perform private.assert_member(p_studio_id);
  select timezone into v_tz from public.studios where id = p_studio_id;
  return coalesce((
    select jsonb_agg(to_jsonb(b) || jsonb_build_object(
             'resource_name', r.name,
             'local_start', to_char(b.starts_at at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI'),
             'local_end', to_char(b.ends_at at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI'))
           order by b.starts_at)
      from public.bookings b join public.resources r on r.id = b.resource_id
     where b.studio_id = p_studio_id and b.starts_at < p_to and b.blocked_until > p_from), '[]'::jsonb);
end $$;

-- Owner slots: like the public list, but returns per-bay availability and
-- ignores the lead time / horizon.
create or replace function public.owner_slots(p_studio_id uuid, p_service_id uuid, p_day date, p_exclude_booking uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text;
begin
  perform private.assert_member(p_studio_id);
  if not exists (select 1 from public.services where id = p_service_id and studio_id = p_studio_id) then
    raise exception 'NOT_FOUND: service' using errcode = 'P0002';
  end if;
  select timezone into v_tz from public.studios where id = p_studio_id;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'starts_at', c.starts_at, 'ends_at', c.ends_at,
             'local_time', to_char(c.starts_at at time zone v_tz, 'HH24:MI'),
             'resource_ids', (select coalesce(jsonb_agg(f), '[]'::jsonb)
                                from private.free_resources(p_service_id, c.starts_at, c.blocked_until, p_exclude_booking) f))
           order by c.starts_at)
      from private.candidate_slots(p_service_id, p_day) c), '[]'::jsonb);
end $$;

-- Manual booking by the owner: same constraint, same idempotency.
-- p_starts_at must be a candidate slot unless p_outside_hours = true
-- (intraday services only; multi-day always follows the schedule).
create or replace function public.owner_create_booking(
  p_studio_id uuid, p_service_id uuid, p_starts_at timestamptz, p_resource_id uuid,
  p_name text, p_phone text, p_car text, p_comment text,
  p_idempotency_key uuid, p_outside_hours boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_svc public.services; v_tz text; v_slot record; v_hash text; v_id uuid;
  v_phone text := private.normalize_phone(p_phone);
begin
  perform private.assert_member(p_studio_id);
  select * into v_svc from public.services where id = p_service_id and studio_id = p_studio_id;
  if not found then raise exception 'NOT_FOUND: service' using errcode = 'P0002'; end if;
  if v_phone is null or v_phone !~ '^\+?[0-9]{10,15}$' then
    raise exception 'VALIDATION: phone' using errcode = '22023';
  end if;
  if p_resource_id is not null and not exists (
      select 1 from public.service_resources where service_id = p_service_id and resource_id = p_resource_id) then
    raise exception 'VALIDATION: bay is not compatible with the service' using errcode = '22023';
  end if;
  select timezone into v_tz from public.studios where id = p_studio_id;
  select * into v_slot from private.candidate_slots(p_service_id, (p_starts_at at time zone v_tz)::date) c
   where c.starts_at = p_starts_at;
  if not found then
    if coalesce(p_outside_hours, false) and v_svc.duration_min is not null then
      select p_starts_at as starts_at,
             p_starts_at + make_interval(mins => v_svc.duration_min) as ends_at,
             p_starts_at + make_interval(mins => v_svc.duration_min + v_svc.buffer_min) as blocked_until
        into v_slot;
    else
      raise exception 'SLOT_UNAVAILABLE: not a valid start time' using errcode = 'P0001';
    end if;
  end if;
  v_hash := md5(concat_ws('|', p_service_id, extract(epoch from p_starts_at)::bigint, btrim(p_name), v_phone,
                          btrim(coalesce(p_car, '')), btrim(coalesce(p_comment, '')), p_resource_id));
  v_id := private.insert_booking(p_studio_id, v_svc, v_slot.starts_at, v_slot.ends_at, v_slot.blocked_until,
                                 p_resource_id, btrim(p_name), v_phone, btrim(coalesce(p_car, '')),
                                 btrim(coalesce(p_comment, '')), p_idempotency_key, v_hash, 'owner', null);
  return (select to_jsonb(b) from public.bookings b where b.id = v_id);
end $$;

-- Reschedule keeps the booking id; the exclusion constraint guards the move.
create or replace function public.owner_reschedule_booking(
  p_booking_id uuid, p_starts_at timestamptz, p_resource_id uuid default null, p_outside_hours boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  b public.bookings; v_svc public.services; v_tz text; v_slot record; v_res uuid; v_done boolean := false;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode = 'P0002'; end if;
  perform private.assert_member(b.studio_id);
  if b.status not in ('confirmed') then
    raise exception 'INVALID_STATE: only confirmed bookings can be moved' using errcode = 'P0001';
  end if;
  select * into v_svc from public.services where id = b.service_id;
  select timezone into v_tz from public.studios where id = b.studio_id;
  select * into v_slot from private.candidate_slots(b.service_id, (p_starts_at at time zone v_tz)::date) c
   where c.starts_at = p_starts_at;
  if not found then
    if coalesce(p_outside_hours, false) and v_svc.duration_min is not null then
      select p_starts_at as starts_at,
             p_starts_at + make_interval(mins => v_svc.duration_min) as ends_at,
             p_starts_at + make_interval(mins => v_svc.duration_min + v_svc.buffer_min) as blocked_until
        into v_slot;
    else
      raise exception 'SLOT_UNAVAILABLE: not a valid start time' using errcode = 'P0001';
    end if;
  end if;
  if p_resource_id is not null and not exists (
      select 1 from public.service_resources where service_id = b.service_id and resource_id = p_resource_id) then
    raise exception 'VALIDATION: bay is not compatible with the service' using errcode = '22023';
  end if;

  for v_res in
    select f from private.free_resources(b.service_id, v_slot.starts_at, v_slot.blocked_until, b.id) f
     where p_resource_id is null or f = p_resource_id
     order by (f = b.resource_id) desc
  loop
    begin
      update public.bookings
         set starts_at = v_slot.starts_at, ends_at = v_slot.ends_at, blocked_until = v_slot.blocked_until,
             resource_id = v_res, updated_at = now()
       where id = b.id;
      v_done := true;
      exit;
    exception when exclusion_violation then null;
    end;
  end loop;
  if not v_done then raise exception 'SLOT_TAKEN: no free bay for this time' using errcode = 'P0001'; end if;
  return (select to_jsonb(x) from public.bookings x where x.id = b.id);
end $$;

create or replace function public.owner_set_booking_status(p_booking_id uuid, p_status text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode = 'P0002'; end if;
  perform private.assert_member(b.studio_id);
  if p_status not in ('confirmed','in_progress','completed','cancelled','no_show') then
    raise exception 'VALIDATION: status' using errcode = '22023';
  end if;
  begin
    update public.bookings
       set status = p_status,
           cancelled_by = case when p_status = 'cancelled' then 'owner' else null end,
           updated_at = now()
     where id = b.id;
  exception when exclusion_violation then
    raise exception 'SLOT_TAKEN: the bay is already occupied at this time' using errcode = 'P0001';
  end;
  return (select to_jsonb(x) from public.bookings x where x.id = b.id);
end $$;

-- ---------------------------------------------------------------------
-- Content management
-- ---------------------------------------------------------------------
create or replace function public.owner_update_studio(p_studio_id uuid, p_patch jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_member(p_studio_id);
  update public.studios set
    name          = coalesce(p_patch->>'name', name),
    timezone      = coalesce(p_patch->>'timezone', timezone),
    phone         = case when p_patch ? 'phone' then nullif(p_patch->>'phone','') else phone end,
    email         = case when p_patch ? 'email' then nullif(p_patch->>'email','') else email end,
    address       = case when p_patch ? 'address' then nullif(p_patch->>'address','') else address end,
    map_url       = case when p_patch ? 'map_url' then nullif(p_patch->>'map_url','') else map_url end,
    messenger_url = case when p_patch ? 'messenger_url' then nullif(p_patch->>'messenger_url','') else messenger_url end,
    content       = case when p_patch ? 'content' then p_patch->'content' else content end,
    slot_step_min = coalesce((p_patch->>'slot_step_min')::int, slot_step_min),
    min_lead_min  = coalesce((p_patch->>'min_lead_min')::int, min_lead_min),
    horizon_days  = coalesce((p_patch->>'horizon_days')::int, horizon_days),
    client_cancel_min_hours = coalesce((p_patch->>'client_cancel_min_hours')::int, client_cancel_min_hours)
  where id = p_studio_id;
  return (select to_jsonb(s) from public.studios s where s.id = p_studio_id);
end $$;

create or replace function public.owner_save_service(p_studio_id uuid, p_service jsonb, p_resource_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid := nullif(p_service->>'id','')::uuid;
begin
  perform private.assert_member(p_studio_id);
  if v_id is null then
    insert into public.services(studio_id, title, summary, description, duration_min, duration_days, buffer_min,
                                price_from, price_note, is_active, sort)
    values (p_studio_id, p_service->>'title', p_service->>'summary', p_service->>'description',
            (p_service->>'duration_min')::int, (p_service->>'duration_days')::int,
            coalesce((p_service->>'buffer_min')::int, 0), (p_service->>'price_from')::numeric,
            nullif(p_service->>'price_note',''), coalesce((p_service->>'is_active')::boolean, true),
            coalesce((p_service->>'sort')::int, 0))
    returning id into v_id;
  else
    update public.services set
      title = p_service->>'title', summary = p_service->>'summary', description = p_service->>'description',
      duration_min = (p_service->>'duration_min')::int, duration_days = (p_service->>'duration_days')::int,
      buffer_min = coalesce((p_service->>'buffer_min')::int, 0), price_from = (p_service->>'price_from')::numeric,
      price_note = nullif(p_service->>'price_note',''), is_active = coalesce((p_service->>'is_active')::boolean, true),
      sort = coalesce((p_service->>'sort')::int, sort), updated_at = now()
    where id = v_id and studio_id = p_studio_id;
    if not found then raise exception 'NOT_FOUND: service' using errcode = 'P0002'; end if;
  end if;
  if p_resource_ids is not null then
    delete from public.service_resources where service_id = v_id;
    insert into public.service_resources(studio_id, service_id, resource_id)
    select p_studio_id, v_id, r from unnest(p_resource_ids) r;  -- composite FK rejects foreign bays
  end if;
  return (select to_jsonb(s) from public.services s where s.id = v_id);
end $$;

create or replace function public.owner_save_resource(p_studio_id uuid, p_resource jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid := nullif(p_resource->>'id','')::uuid;
begin
  perform private.assert_member(p_studio_id);
  if v_id is null then
    insert into public.resources(studio_id, name, is_active, sort)
    values (p_studio_id, p_resource->>'name', coalesce((p_resource->>'is_active')::boolean, true),
            coalesce((p_resource->>'sort')::int, 0))
    returning id into v_id;
  else
    update public.resources set name = p_resource->>'name',
           is_active = coalesce((p_resource->>'is_active')::boolean, is_active),
           sort = coalesce((p_resource->>'sort')::int, sort)
     where id = v_id and studio_id = p_studio_id;
    if not found then raise exception 'NOT_FOUND: resource' using errcode = 'P0002'; end if;
  end if;
  return (select to_jsonb(r) from public.resources r where r.id = v_id);
end $$;

-- Replace the weekly schedule. Existing bookings are NOT touched.
create or replace function public.owner_save_hours(p_studio_id uuid, p_hours jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_member(p_studio_id);
  delete from public.working_hours where studio_id = p_studio_id;
  insert into public.working_hours(studio_id, weekday, starts, ends)
  select p_studio_id, (h->>'weekday')::smallint, (h->>'starts')::time, (h->>'ends')::time
    from jsonb_array_elements(p_hours) h;
  return public.owner_bundle(p_studio_id)->'hours';
end $$;

create or replace function public.owner_save_exception(p_studio_id uuid, p_day date, p_is_closed boolean, p_intervals jsonb, p_note text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_member(p_studio_id);
  delete from public.schedule_exceptions where studio_id = p_studio_id and day = p_day;
  if p_is_closed then
    insert into public.schedule_exceptions(studio_id, day, is_closed, note) values (p_studio_id, p_day, true, p_note);
  elsif p_intervals is not null then
    insert into public.schedule_exceptions(studio_id, day, is_closed, starts, ends, note)
    select p_studio_id, p_day, false, (i->>'starts')::time, (i->>'ends')::time, p_note
      from jsonb_array_elements(p_intervals) i;
  end if;
  return public.owner_bundle(p_studio_id)->'exceptions';
end $$;

-- ---------------------------------------------------------------------
-- Gallery: every operation touches exactly one item.
-- ---------------------------------------------------------------------
create or replace function public.owner_gallery_add(p_studio_id uuid, p_image_path text, p_caption text, p_alt text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.assert_member(p_studio_id);
  insert into public.gallery_items(studio_id, image_path, caption, alt, sort)
  values (p_studio_id, p_image_path, nullif(p_caption,''), nullif(p_alt,''),
          coalesce((select max(sort) + 1 from public.gallery_items where studio_id = p_studio_id), 0))
  returning id into v_id;
  return (select to_jsonb(g) from public.gallery_items g where g.id = v_id);
end $$;

create or replace function public.owner_gallery_update(p_item_id uuid, p_caption text, p_alt text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_studio uuid;
begin
  select studio_id into v_studio from public.gallery_items where id = p_item_id;
  if not found then raise exception 'NOT_FOUND: gallery item' using errcode = 'P0002'; end if;
  perform private.assert_member(v_studio);
  update public.gallery_items set caption = nullif(p_caption,''), alt = nullif(p_alt,''), updated_at = now()
   where id = p_item_id;
  return (select to_jsonb(g) from public.gallery_items g where g.id = p_item_id);
end $$;

-- Returns the previous path so the client can delete the old object.
create or replace function public.owner_gallery_replace_image(p_item_id uuid, p_image_path text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare g public.gallery_items;
begin
  select * into g from public.gallery_items where id = p_item_id for update;
  if not found then raise exception 'NOT_FOUND: gallery item' using errcode = 'P0002'; end if;
  perform private.assert_member(g.studio_id);
  update public.gallery_items set image_path = p_image_path, version = version + 1, updated_at = now()
   where id = p_item_id;
  return jsonb_build_object('old_path', g.image_path,
                            'item', (select to_jsonb(x) from public.gallery_items x where x.id = p_item_id));
end $$;

create or replace function public.owner_gallery_delete(p_item_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare g public.gallery_items;
begin
  select * into g from public.gallery_items where id = p_item_id;
  if not found then raise exception 'NOT_FOUND: gallery item' using errcode = 'P0002'; end if;
  perform private.assert_member(g.studio_id);
  delete from public.gallery_items where id = p_item_id;
  return jsonb_build_object('old_path', g.image_path);
end $$;

create or replace function public.owner_gallery_reorder(p_studio_id uuid, p_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_member(p_studio_id);
  update public.gallery_items g set sort = o.ord - 1, updated_at = now()
    from unnest(p_ids) with ordinality as o(id, ord)
   where g.id = o.id and g.studio_id = p_studio_id;
  return public.owner_bundle(p_studio_id)->'gallery';
end $$;

-- Used by Storage policies / the local storage gateway.
create or replace function public.can_manage_studio(p_studio_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_member(p_studio_id)
$$;

-- >>> 20261215000300_rls_and_grants.sql
-- =====================================================================
-- Row Level Security and function privileges.
-- The app talks to the database ONLY through the RPC functions above.
-- Direct table access: anon gets nothing; members may read their own
-- studio's rows (useful for dashboards / Supabase Studio). All writes go
-- through security definer functions that re-check membership.
-- =====================================================================

alter table public.studios             enable row level security;
alter table public.studio_members      enable row level security;
alter table public.services            enable row level security;
alter table public.resources           enable row level security;
alter table public.service_resources   enable row level security;
alter table public.working_hours       enable row level security;
alter table public.schedule_exceptions enable row level security;
alter table public.bookings            enable row level security;
alter table public.gallery_items       enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

create policy studios_member_read on public.studios for select to authenticated
  using ((select private.is_member(id)));
create policy members_self_read on public.studio_members for select to authenticated
  using (user_id = (select auth.uid()));
create policy services_member_read on public.services for select to authenticated
  using ((select private.is_member(studio_id)));
create policy resources_member_read on public.resources for select to authenticated
  using ((select private.is_member(studio_id)));
create policy service_resources_member_read on public.service_resources for select to authenticated
  using ((select private.is_member(studio_id)));
create policy hours_member_read on public.working_hours for select to authenticated
  using ((select private.is_member(studio_id)));
create policy exceptions_member_read on public.schedule_exceptions for select to authenticated
  using ((select private.is_member(studio_id)));
create policy bookings_member_read on public.bookings for select to authenticated
  using ((select private.is_member(studio_id)));
create policy gallery_member_read on public.gallery_items for select to authenticated
  using ((select private.is_member(studio_id)));

-- private.is_member is referenced by policies -> authenticated needs usage.
grant usage on schema private to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid) to authenticated;

-- Function privileges: deny by default, then allow explicitly.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.get_studio_public(text)                                   to anon, authenticated;
grant execute on function public.get_available_days(text, uuid, date, date)                to anon, authenticated;
grant execute on function public.get_available_slots(text, uuid, date)                     to anon, authenticated;
grant execute on function public.create_booking(text, uuid, timestamptz, text, text, text, text, boolean, uuid) to anon, authenticated;
grant execute on function public.get_booking(uuid, text)                                   to anon, authenticated;
grant execute on function public.cancel_booking(uuid, text)                                to anon, authenticated;

grant execute on function public.my_studios()                                              to authenticated;
grant execute on function public.owner_bundle(uuid)                                        to authenticated;
grant execute on function public.owner_list_bookings(uuid, timestamptz, timestamptz)       to authenticated;
grant execute on function public.owner_slots(uuid, uuid, date, uuid)                       to authenticated;
grant execute on function public.owner_create_booking(uuid, uuid, timestamptz, uuid, text, text, text, text, uuid, boolean) to authenticated;
grant execute on function public.owner_reschedule_booking(uuid, timestamptz, uuid, boolean) to authenticated;
grant execute on function public.owner_set_booking_status(uuid, text)                      to authenticated;
grant execute on function public.owner_update_studio(uuid, jsonb)                          to authenticated;
grant execute on function public.owner_save_service(uuid, jsonb, uuid[])                   to authenticated;
grant execute on function public.owner_save_resource(uuid, jsonb)                          to authenticated;
grant execute on function public.owner_save_hours(uuid, jsonb)                             to authenticated;
grant execute on function public.owner_save_exception(uuid, date, boolean, jsonb, text)    to authenticated;
grant execute on function public.owner_gallery_add(uuid, text, text, text)                 to authenticated;
grant execute on function public.owner_gallery_update(uuid, text, text)                    to authenticated;
grant execute on function public.owner_gallery_replace_image(uuid, text)                   to authenticated;
grant execute on function public.owner_gallery_delete(uuid)                                to authenticated;
grant execute on function public.owner_gallery_reorder(uuid, uuid[])                       to authenticated;
grant execute on function public.can_manage_studio(uuid)                                   to authenticated;

-- >>> 20261215000400_storage.sql
-- @supabase-only  (the local backend implements the same rule in server/local-backend.mjs)
-- Public-read gallery bucket; writes only by members of the studio whose id
-- is the first path segment: "<studio_id>/<file>".

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gallery', 'gallery', true, 8388608, array['image/jpeg','image/png','image/webp','image/avif'])
on conflict (id) do nothing;

create policy gallery_member_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'gallery'
              and public.can_manage_studio(((storage.foldername(name))[1])::uuid));

create policy gallery_member_update on storage.objects for update to authenticated
  using (bucket_id = 'gallery' and public.can_manage_studio(((storage.foldername(name))[1])::uuid));

create policy gallery_member_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gallery' and public.can_manage_studio(((storage.foldername(name))[1])::uuid));

-- >>> 20261215000500_service_draft_duration.sql
-- A service imported from a directory (e.g. 2GIS) may have a price but no
-- known duration. Such a service may be stored as a hidden draft
-- (is_active = false) with no duration; an active service must still have
-- exactly one of duration_min / duration_days, so online booking never
-- sees a service it cannot schedule.
alter table public.services drop constraint if exists services_one_duration;
alter table public.services add constraint services_one_duration check (
  ((duration_min is null) <> (duration_days is null))
  or (not is_active and duration_min is null and duration_days is null)
);

-- >>> 20261215000600_booking_price_note.sql
-- Bookings snapshot the price the client saw. Until now only price_from was
-- kept, so a fixed price written as a note ("1 000 ₽") showed up on the
-- confirmation as "после осмотра". Keep price_note too.
alter table public.bookings add column if not exists price_note text;

create or replace function private.bookings_snapshot_price_note()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.price_note is null and new.price_from is null then
    select s.price_note into new.price_note from public.services s where s.id = new.service_id;
  end if;
  return new;
end $$;

drop trigger if exists bookings_snapshot_price_note on public.bookings;
create trigger bookings_snapshot_price_note before insert on public.bookings
  for each row execute function private.bookings_snapshot_price_note();

-- Existing rows: take the service's current note (best available value).
update public.bookings b set price_note = s.price_note
  from public.services s
 where s.id = b.service_id and b.price_note is null and b.price_from is null and s.price_note is not null;

create or replace function private.booking_view(p_id uuid, p_with_token boolean)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
           'id', b.id,
           'status', b.status,
           'service_title', b.service_title,
           'price_from', b.price_from,
           'price_note', b.price_note,
           'starts_at', b.starts_at,
           'ends_at', b.ends_at,
           'local_start', to_char(b.starts_at at time zone st.timezone, 'YYYY-MM-DD"T"HH24:MI'),
           'local_end',   to_char(b.ends_at   at time zone st.timezone, 'YYYY-MM-DD"T"HH24:MI'),
           'timezone', st.timezone,
           'resource_name', r.name,
           'customer_name', b.customer_name,
           'car', b.car,
           'studio', jsonb_build_object('name', st.name, 'slug', st.slug, 'phone', st.phone,
                                        'address', st.address, 'map_url', st.map_url, 'is_demo', st.is_demo),
           'can_cancel', b.status = 'confirmed'
                         and b.starts_at - make_interval(hours => st.client_cancel_min_hours) > now(),
           'cancel_min_hours', st.client_cancel_min_hours,
           'manage_token', case when p_with_token then private.manage_token(b.id) end)
    from public.bookings b
    join public.studios st on st.id = b.studio_id
    join public.resources r on r.id = b.resource_id
   where b.id = p_id
$$;

-- >>> production-setup.sql
-- One-time production setup for "Волгарь-авто" (run in Supabase → SQL Editor
-- after `supabase db push`, and after the owner user exists in Authentication).
-- Not a migration and not the demo seed: it only creates the studio row and
-- gives the owner access. All content comes from scripts/publish-data.ps1.

insert into public.studios (slug, name, timezone, is_demo)
values ('volgar-avto', 'Волгарь-авто', 'Europe/Samara', false)
on conflict (slug) do nothing;

insert into public.studio_members (studio_id, user_id, role)
select s.id, u.id, 'owner'
  from public.studios s, auth.users u
 where s.slug = 'volgar-avto' and u.email = 'v25463681@gmail.com'
on conflict do nothing;

-- Check: must return one row.
select s.slug, u.email, m.role
  from public.studio_members m
  join public.studios s on s.id = m.studio_id
  join auth.users u on u.id = m.user_id
 where s.slug = 'volgar-avto';
