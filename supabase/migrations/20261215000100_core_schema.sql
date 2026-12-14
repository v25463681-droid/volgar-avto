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
