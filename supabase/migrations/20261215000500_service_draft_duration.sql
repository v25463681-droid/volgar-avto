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
