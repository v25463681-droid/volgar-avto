// Applies owner-provided booking settings (work places + service durations)
// through the owner RPCs, then shows the services on the site.
//   node scripts/apply-owner-settings.mjs data/volgar-avto.owner.json
// Env: same as scripts/import-2gis.mjs.
import { readFileSync, existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/apply-owner-settings.mjs <owner.json>'); process.exit(2); }
for (const f of ['.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const env = (k, fb) => process.env[k] ?? (fb ? process.env[fb] : undefined);
const sb = createClient(env('VITE_SUPABASE_URL'), env('VITE_SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
const slug = env('VITE_STUDIO_SLUG') ?? 'demo';
const rpc = async (fn, params) => { const { data, error } = await sb.rpc(fn, params); if (error) throw new Error(`${fn}: ${error.message}`); return data; };

const { error } = await sb.auth.signInWithPassword({ email: env('OWNER_EMAIL', 'LOCAL_OWNER_EMAIL'), password: env('OWNER_PASSWORD', 'LOCAL_OWNER_PASSWORD') });
if (error) { console.error('sign-in failed:', error.message); process.exit(1); }
const sid = (await rpc('my_studios', {})).find((s) => s.slug === slug)?.id;
if (!sid) { console.error(`not a member of "${slug}"`); process.exit(1); }

const cfg = JSON.parse(readFileSync(file, 'utf8'));
let b = await rpc('owner_bundle', { p_studio_id: sid });

// Work places: create missing ones by name (active), keep existing.
let sort = 1;
for (const name of cfg.resources) {
  const cur = b.resources.find((r) => r.name === name);
  await rpc('owner_save_resource', { p_studio_id: sid, p_resource: { id: cur?.id ?? null, name, is_active: true, sort: sort++ } });
  console.log(`place: ${name} ${cur ? '(kept)' : '(added)'}`);
}
b = await rpc('owner_bundle', { p_studio_id: sid });
const placeIds = b.resources.filter((r) => cfg.resources.includes(r.name)).map((r) => r.id);

for (const s of cfg.services) {
  const cur = b.services.find((x) => x.title === s.title);
  if (!cur) { console.error(`service not found: ${s.title}`); process.exitCode = 1; continue; }
  await rpc('owner_save_service', { p_studio_id: sid, p_resource_ids: placeIds, p_service: {
    ...cur, duration_min: s.duration_min ?? null, duration_days: s.duration_days ?? null,
    buffer_min: s.buffer_min ?? cur.buffer_min ?? 0, is_active: true,
  } });
  console.log(`service on: ${s.title} — ${s.duration_min ?? s.duration_days + ' d'} min, places ${placeIds.length}`);
}
await sb.auth.signOut();
console.log('done');
