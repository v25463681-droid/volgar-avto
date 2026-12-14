// Local PostgreSQL (PGlite, WASM build of real PostgreSQL) used for development
// and tests. It runs the SAME migration files that are deployed to Supabase.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'supabase', 'migrations');

export async function createDb(dataDir) {
  const db = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { pgcrypto, btree_gist } });
  await db.waitReady;
  return db;
}

export async function migrate(db, { seed = true } = {}) {
  await db.exec(readFileSync(join(root, 'server', 'local-auth-stub.sql'), 'utf8'));
  await db.exec(`create schema if not exists local_meta;
    create table if not exists local_meta.migrations(name text primary key, applied_at timestamptz default now());`);
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const applied = [];
  for (const f of files) {
    const sql = readFileSync(join(migrationsDir, f), 'utf8');
    if (sql.startsWith('-- @supabase-only')) continue;
    const done = await db.query('select 1 from local_meta.migrations where name = $1', [f]);
    if (done.rows.length) continue;
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('insert into local_meta.migrations(name) values ($1)', [f]);
    });
    applied.push(f);
  }
  if (seed) await db.exec(readFileSync(join(root, 'supabase', 'seed.sql'), 'utf8'));
  return applied;
}

const signatureCache = new Map();
async function signature(db, fn) {
  if (signatureCache.has(fn)) return signatureCache.get(fn);
  const r = await db.query(
    `select p.proargnames as names, (select array_agg(format_type(t, null) order by o)
        from unnest(p.proargtypes) with ordinality u(t, o)) as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`, [fn]);
  if (r.rows.length !== 1) return null;
  const sig = {};
  (r.rows[0].names || []).forEach((n, i) => { sig[n] = r.rows[0].types[i]; });
  signatureCache.set(fn, sig);
  return sig;
}

function encode(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'jsonb' || type === 'json') return JSON.stringify(value);
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) throw Object.assign(new Error('expected array'), { code: '22023' });
    return '{' + value.map((v) => '"' + String(v).replace(/(["\\])/g, '\\$1') + '"').join(',') + '}';
  }
  return String(value);
}

/**
 * Call a public RPC function as a given role, mirroring PostgREST:
 * SET LOCAL ROLE + request.jwt.claims inside one transaction.
 * @param {PGlite} db
 * @param {{ role?: string, claims?: Record<string, unknown> | null }} who
 * @param {string} fn
 * @param {Record<string, unknown>} [args]
 * @returns {Promise<any>}
 */
export async function callRpc(db, { role = 'anon', claims = null }, fn, args = {}) {
  if (!/^[a-z_][a-z0-9_]*$/.test(fn)) throw Object.assign(new Error('bad function name'), { code: '42883' });
  const sig = await signature(db, fn);
  if (!sig) throw Object.assign(new Error(`function public.${fn} not found`), { code: 'PGRST202', status: 404 });
  const names = Object.keys(args);
  for (const n of names) if (!(n in sig)) throw Object.assign(new Error(`unknown argument ${n}`), { code: 'PGRST202', status: 404 });
  const params = names.map((n) => encode(args[n], sig[n]));
  const call = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}::${sig[n]}`).join(', ')}) as r`;
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims ? JSON.stringify(claims) : '']);
    await tx.exec(`set local role ${role === 'authenticated' ? 'authenticated' : 'anon'}`);
    const res = await tx.query(call, params);
    return res.rows[0].r;
  });
}

export async function createUser(db, email, password) {
  const r = await db.query(
    `insert into auth.users(email, encrypted_password)
     values ($1, extensions.crypt($2, extensions.gen_salt('bf')))
     on conflict (email) do update set encrypted_password = excluded.encrypted_password
     returning id`, [email, password]);
  return r.rows[0].id;
}

export async function verifyUser(db, email, password) {
  const r = await db.query(
    `select id, email from auth.users
      where email = $1 and encrypted_password = extensions.crypt($2, encrypted_password)`, [email, password]);
  return r.rows[0] || null;
}

export async function addMember(db, studioSlug, userId, role = 'owner') {
  await db.query(
    `insert into public.studio_members(studio_id, user_id, role)
     select id, $2, $3 from public.studios where slug = $1 on conflict do nothing`, [studioSlug, userId, role]);
}
