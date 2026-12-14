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
