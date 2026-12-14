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
