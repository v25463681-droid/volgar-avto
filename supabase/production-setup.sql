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
