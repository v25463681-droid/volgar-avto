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
