// Imports a studio card collected from 2GIS (data/*.2gis.json) through the
// same owner RPCs the cabinet uses, signed in as the studio owner. Nothing is
// written with elevated keys; RLS and member checks apply as usual.
//
//   node scripts/import-2gis.mjs data/volgar-avto.2gis.json [--replace-gallery] [--deactivate-demo-bays]
//
// Env: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_STUDIO_SLUG, VITE_STORAGE_BUCKET
//      OWNER_EMAIL / OWNER_PASSWORD (fallback: LOCAL_OWNER_EMAIL / LOCAL_OWNER_PASSWORD from .env.local)
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('usage: node scripts/import-2gis.mjs <data.json> [--replace-gallery] [--deactivate-demo-bays]'); process.exit(2); }
const replaceGallery = args.includes('--replace-gallery');
const deactivateDemoBays = args.includes('--deactivate-demo-bays');

for (const f of ['.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const env = (k, fb) => process.env[k] ?? (fb ? process.env[fb] : undefined);
const url = env('VITE_SUPABASE_URL'), anon = env('VITE_SUPABASE_ANON_KEY');
const slug = env('VITE_STUDIO_SLUG') ?? 'demo', bucket = env('VITE_STORAGE_BUCKET') ?? 'gallery';
const email = env('OWNER_EMAIL', 'LOCAL_OWNER_EMAIL'), password = env('OWNER_PASSWORD', 'LOCAL_OWNER_PASSWORD');
if (!url || !anon || !email || !password) { console.error('missing env: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, OWNER_EMAIL, OWNER_PASSWORD'); process.exit(2); }

const data = JSON.parse(readFileSync(file, 'utf8'));
const photoDir = join(dirname(resolve(file)), '2gis-photos');
const sb = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

async function rpc(fn, params) {
  const { data: d, error } = await sb.rpc(fn, params);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return d;
}

const { error: authErr } = await sb.auth.signInWithPassword({ email, password });
if (authErr) { console.error('sign-in failed:', authErr.message); process.exit(1); }

const studios = await rpc('my_studios', {});
const target = studios.find((s) => s.slug === slug);
if (!target) { console.error(`owner is not a member of studio "${slug}"`); process.exit(1); }
const sid = target.id;
let b = await rpc('owner_bundle', { p_studio_id: sid });

// 1. Studio card + content (merged: keys not in the import stay as they are).
const st = data.studio;
await rpc('owner_update_studio', { p_studio_id: sid, p_patch: {
  name: st.name, timezone: st.timezone, phone: st.phone ?? '', email: st.email ?? '', address: st.address ?? '',
  map_url: st.map_url ?? '', messenger_url: st.messenger_url ?? '',
  content: { ...(b.studio.content ?? {}), ...st.content },
} });
console.log(`studio: ${st.name} (${st.timezone})`);

// 2. Weekly hours.
const h = data.hours;
await rpc('owner_save_hours', { p_studio_id: sid, p_hours: h.weekdays.map((weekday) => ({ weekday, starts: h.starts, ends: h.ends })) });
console.log(`hours: days ${h.weekdays.join(',')} ${h.starts}-${h.ends}`);

// 3. Services. Imported services with no known duration are stored hidden.
//    A service already present with the same title keeps its duration, bays and visibility.
const imported = new Set(data.services.map((s) => s.title));
let sort = 1;
for (const s of data.services) {
  const cur = b.services.find((x) => x.title === s.title);
  const hasDuration = cur && (cur.duration_min != null || cur.duration_days != null);
  await rpc('owner_save_service', { p_studio_id: sid, p_resource_ids: cur ? cur.resource_ids : [], p_service: {
    id: cur?.id ?? null, title: s.title, summary: s.summary ?? null, description: cur?.description ?? null,
    duration_min: hasDuration ? cur.duration_min : null, duration_days: hasDuration ? cur.duration_days : null,
    buffer_min: cur?.buffer_min ?? 0, price_from: s.price_from, price_note: s.price_note ?? '',
    is_active: hasDuration ? cur.is_active : false, sort: sort++,
  } });
  console.log(`service: ${s.title} — ${hasDuration ? 'updated (duration kept)' : 'saved hidden, duration not set'}`);
}
// Services not on the card are hidden and moved after the imported ones (kept, since bookings may reference them).
let tail = 900;
for (const cur of b.services) {
  if (imported.has(cur.title)) continue;
  if (!cur.is_active && cur.sort >= 900) continue;
  await rpc('owner_save_service', { p_studio_id: sid, p_resource_ids: cur.resource_ids, p_service: { ...cur, is_active: false, sort: tail++ } });
  console.log(`service hidden (not in 2GIS): ${cur.title}`);
}

// 4. Demo bays from the seed are not real data for this business.
if (deactivateDemoBays) {
  for (const r of b.resources.filter((r) => /^Бокс [12]$/.test(r.name) && r.is_active)) {
    await rpc('owner_save_resource', { p_studio_id: sid, p_resource: { id: r.id, name: r.name, is_active: false, sort: r.sort } });
    console.log(`bay deactivated (demo): ${r.name}`);
  }
}

// 5. Gallery.
b = await rpc('owner_bundle', { p_studio_id: sid });
if (replaceGallery) {
  for (const g of b.gallery) {
    const { old_path } = await rpc('owner_gallery_delete', { p_item_id: g.id });
    if (old_path) await sb.storage.from(bucket).remove([old_path]);
  }
  console.log(`gallery: removed ${b.gallery.length} existing item(s)`);
  b.gallery = [];
}
const existingCaptions = new Set(b.gallery.map((g) => `${g.caption}|${g.alt}`));
for (const p of data.photos ?? []) {
  if (existingCaptions.has(`${p.caption}|${p.alt}`)) { console.log(`photo skipped (already there): ${p.file}`); continue; }
  const bytes = readFileSync(join(photoDir, p.file));
  const path = `${sid}/${randomUUID()}.jpg`;
  const { error } = await sb.storage.from(bucket).upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(`upload ${p.file}: ${error.message}`);
  await rpc('owner_gallery_add', { p_studio_id: sid, p_image_path: path, p_caption: p.caption, p_alt: p.alt });
  console.log(`photo: ${p.file} — ${p.caption}`);
}

await sb.auth.signOut();
console.log('done');
