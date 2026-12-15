// Integration tests for the booking engine. They run the real migration files
// on PGlite (PostgreSQL compiled to WASM) and call the RPCs as anon /
// authenticated roles, exactly like PostgREST would.
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDb, migrate, callRpc, createUser, addMember } from '../../server/db.mjs';

type Db = Awaited<ReturnType<typeof createDb>>;
let db: Db;
const anon = { role: 'anon' as const, claims: null };
const asUser = (id: string) => ({ role: 'authenticated' as const, claims: { sub: id, role: 'authenticated' } });

let ownerA: string; // owner of "demo"
let ownerB: string; // owner of "other"
let stranger: string;
let services: Record<string, string> = {};
let bays: Record<string, string> = {};

/** Next Monday at least 7 days ahead (inside the default 30-day horizon). */
function futureWeekday(isoDow: number, minAhead = 7): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + minAhead);
  while (((d.getUTCDay() + 6) % 7) + 1 !== isoDow) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const MON = futureWeekday(1);
// 14+ days ahead: the multi-day job runs Sat→Mon, and that Monday must never be MON
// (MON is 7–13 days ahead and is filled by the earlier tests).
const SAT = futureWeekday(6, 14);
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`).toISOString(); // Europe/Moscow, no DST

const client = (overrides: Record<string, unknown> = {}) => ({
  p_slug: 'demo', p_name: 'Иван Тестов', p_phone: '+7 900 000-00-01', p_car: 'Test car',
  p_comment: '', p_consent: true, p_idempotency_key: randomUUID(), ...overrides,
});

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ message: expect.stringContaining(code) });
}

beforeAll(async () => {
  db = await createDb();
  await migrate(db);
  ownerA = await createUser(db, 'owner-a@studio.test', randomUUID());
  ownerB = await createUser(db, 'owner-b@studio.test', randomUUID());
  stranger = await createUser(db, 'stranger@studio.test', randomUUID());
  await addMember(db, 'demo', ownerA);
  await db.exec(`insert into public.studios(slug, name) values ('other', 'Other studio');
                 insert into public.resources(studio_id, name) select id, 'Other bay' from public.studios where slug = 'other';`);
  await addMember(db, 'other', ownerB);
  const s = await db.query<{ title: string; id: string }>(`select s.title, s.id from public.services s join public.studios st on st.id = s.studio_id where st.slug = 'demo'`);
  services = Object.fromEntries(s.rows.map((r) => [r.title, r.id]));
  const r = await db.query<{ name: string; id: string }>(`select name, id from public.resources`);
  bays = Object.fromEntries(r.rows.map((x) => [x.name, x.id]));
}, 60_000);

describe('public catalog', () => {
  it('returns studio content and services without any booking data', async () => {
    const st = await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' });
    expect(st.name).toBe('[НАЗВАНИЕ КОМПАНИИ]');
    expect(st.services).toHaveLength(5);
    expect(JSON.stringify(st)).not.toContain('customer');
  });
  it('unknown studio -> NOT_FOUND', async () => {
    await rejects(callRpc(db, anon, 'get_studio_public', { p_slug: 'nope' }), 'NOT_FOUND');
  });
});

describe('slot generation', () => {
  it('respects working intervals, lunch break and duration', async () => {
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Детейлинг-мойка'], p_day: MON });
    const times = slots.map((s: any) => s.local_time);
    expect(times[0]).toBe('09:00');
    expect(times).toContain('11:00');      // ends exactly 13:00
    expect(times).not.toContain('11:30');  // would cross the lunch break
    expect(times).not.toContain('13:00');
    expect(times).toContain('14:00');
    expect(times.at(-1)).toBe('18:00');    // ends exactly 20:00
    expect(slots[0].free).toBe(2);
  });
  it('closed day (Sunday) has no slots', async () => {
    const sun = futureWeekday(7);
    expect(await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Детейлинг-мойка'], p_day: sun })).toEqual([]);
  });
  it('day outside the horizon has no slots', async () => {
    const far = new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
    expect(await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Детейлинг-мойка'], p_day: far })).toEqual([]);
  });
});

describe('booking creation', () => {
  it('distributes simultaneous bookings across bays, then refuses', async () => {
    const t = at(MON, '09:00');
    const a = await callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: t }));
    const b = await callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: t, p_phone: '+79000000002' }));
    expect(a.status).toBe('confirmed');
    expect(new Set([a.resource_name, b.resource_name])).toEqual(new Set(['Бокс 1', 'Бокс 2']));
    expect(a.manage_token).toMatch(/^[0-9a-f]{64}$/);
    await rejects(callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: t, p_phone: '+79000000003' })), 'SLOT_TAKEN');
  });
  it('buffer keeps the bay blocked after the job', async () => {
    // Both bays: 09:00–11:00 + 15 min buffer -> 11:00 must not be offered.
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Детейлинг-мойка'], p_day: MON });
    const times = slots.map((s: any) => s.local_time);
    expect(times).not.toContain('09:30');
    expect(times).not.toContain('11:00');
    expect(times).toContain('14:00');
  });
  it('is idempotent: same key + same payload returns the same booking', async () => {
    const args = client({ p_service_id: services['Полировка фар'], p_starts_at: at(MON, '14:00') });
    const first = await callRpc(db, anon, 'create_booking', args);
    const retry = await callRpc(db, anon, 'create_booking', args);
    expect(retry.id).toBe(first.id);
    expect(retry.manage_token).toBe(first.manage_token);
    const n = await db.query(`select count(*)::int n from public.bookings where idempotency_key = $1`, [args.p_idempotency_key]);
    expect((n.rows[0] as any).n).toBe(1);
  });
  it('same key with different payload is rejected and does not change data', async () => {
    const args = client({ p_service_id: services['Полировка фар'], p_starts_at: at(MON, '15:00') });
    const first = await callRpc(db, anon, 'create_booking', args);
    await rejects(callRpc(db, anon, 'create_booking', { ...args, p_phone: '+79990000000' }), 'IDEMPOTENCY_MISMATCH');
    const row = await db.query(`select customer_phone from public.bookings where id = $1`, [first.id]);
    expect((row.rows[0] as any).customer_phone).toBe('+79000000001');
  });
  it('rejects a start time that is not a real slot', async () => {
    await rejects(callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: at(MON, '09:10') })), 'SLOT_UNAVAILABLE');
    await rejects(callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: at(MON, '13:00') })), 'SLOT_UNAVAILABLE');
  });
  it('validates input and consent on the server', async () => {
    await rejects(callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: at(MON, '16:00'), p_phone: '123' })), 'VALIDATION');
    await rejects(callRpc(db, anon, 'create_booking', client({ p_service_id: services['Детейлинг-мойка'], p_starts_at: at(MON, '16:00'), p_consent: false })), 'VALIDATION');
  });
  it('the database itself refuses overlapping rows on one bay (exclusion constraint)', async () => {
    const existing = await db.query<any>(`select * from public.bookings where status = 'confirmed' limit 1`);
    const b = existing.rows[0];
    await expect(db.query(
      `insert into public.bookings(studio_id, service_id, resource_id, starts_at, ends_at, blocked_until, source,
         customer_name, customer_phone, service_title, idempotency_key, request_hash)
       values ($1,$2,$3,$4,$5,$5,'owner','Race','+79000000099','x',gen_random_uuid(),'x')`,
      [b.studio_id, b.service_id, b.resource_id, b.starts_at, b.ends_at])).rejects.toMatchObject({ code: '23P01' });
  });
});

describe('multi-day services', () => {
  it('holds the bay through the night and the day off until the N-th working day closes', async () => {
    const svc = services['Защитное покрытие кузова'];
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: svc, p_day: SAT });
    expect(slots).toHaveLength(1);
    expect(slots[0].local_time).toBe('09:00');
    const monday = new Date(new Date(`${SAT}T12:00:00Z`).getTime() + 2 * 864e5).toISOString().slice(0, 10);
    expect(slots[0].local_end).toBe(`${monday}T20:00`); // Sat + (Sun off) + Mon
    const b = await callRpc(db, anon, 'create_booking', client({ p_service_id: svc, p_starts_at: slots[0].starts_at }));
    expect(b.resource_name).toBe('Бокс 2');
    // Polishing only fits Бокс 2 -> no slots on that Monday at all.
    expect(await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Полировка кузова'], p_day: monday })).toEqual([]);
    // Wash still possible on Monday, but only one bay left.
    const wash = await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Детейлинг-мойка'], p_day: monday });
    expect(wash[0].free).toBe(1);
  });
});

describe('client manage link', () => {
  it('needs the token; phone or id alone is not enough; cancel frees the slot', async () => {
    const t = at(MON, '16:00');
    const b = await callRpc(db, anon, 'create_booking', client({ p_service_id: services['Химчистка салона'], p_starts_at: t }));
    await rejects(callRpc(db, anon, 'get_booking', { p_id: b.id, p_token: 'x'.repeat(64) }), 'NOT_FOUND');
    const view = await callRpc(db, anon, 'get_booking', { p_id: b.id, p_token: b.manage_token });
    expect(view.manage_token).toBeNull();
    expect(view.can_cancel).toBe(true);
    const before = (await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Химчистка салона'], p_day: MON })).find((s: any) => s.local_time === '16:00');
    const c = await callRpc(db, anon, 'cancel_booking', { p_id: b.id, p_token: b.manage_token });
    expect(c.status).toBe('cancelled');
    const after = (await callRpc(db, anon, 'get_available_slots', { p_slug: 'demo', p_service_id: services['Химчистка салона'], p_day: MON })).find((s: any) => s.local_time === '16:00');
    expect(after.free).toBe((before?.free ?? 0) + 1);
    // cancel is idempotent
    expect((await callRpc(db, anon, 'cancel_booking', { p_id: b.id, p_token: b.manage_token })).status).toBe('cancelled');
  });
});

describe('access control', () => {
  it('anon cannot call owner functions or read tables directly', async () => {
    await expect(callRpc(db, anon, 'owner_bundle', { p_studio_id: randomUUID() })).rejects.toMatchObject({ code: '42501' });
    await expect(db.transaction(async (tx) => { await tx.exec('set local role anon'); return tx.query('select * from public.bookings'); }))
      .rejects.toMatchObject({ code: '42501' });
  });
  it('non-members and other studios are refused', async () => {
    const demoId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).id;
    await rejects(callRpc(db, asUser(stranger), 'owner_bundle', { p_studio_id: demoId }), 'FORBIDDEN');
    await rejects(callRpc(db, asUser(ownerB), 'owner_list_bookings', { p_studio_id: demoId, p_from: '2000-01-01', p_to: '2100-01-01' }), 'FORBIDDEN');
    const any = (await db.query<any>(`select id from public.bookings limit 1`)).rows[0];
    await rejects(callRpc(db, asUser(ownerB), 'owner_set_booking_status', { p_booking_id: any.id, p_status: 'cancelled' }), 'FORBIDDEN');
    await rejects(callRpc(db, asUser(ownerB), 'owner_reschedule_booking', { p_booking_id: any.id, p_starts_at: at(MON, '18:00') }), 'FORBIDDEN');
  });
  it('a studio cannot attach another studio bay to its service', async () => {
    const otherId = (await db.query<any>(`select id from public.studios where slug = 'other'`)).rows[0].id;
    await expect(callRpc(db, asUser(ownerB), 'owner_save_service', {
      p_studio_id: otherId, p_service: { title: 'X', duration_min: 60 }, p_resource_ids: [bays['Бокс 1']],
    })).rejects.toMatchObject({ code: '23503' });
  });
  it('RLS: a member reads only own studio bookings', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ownerB })]);
      await tx.exec('set local role authenticated');
      return (await tx.query('select id from public.bookings')).rows;
    });
    expect(rows).toHaveLength(0);
  });
});

describe('owner operations share the same guarantees', () => {
  let demoId: string;
  beforeAll(async () => { demoId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).id; });

  it('manual booking cannot overlap a client booking on the chosen bay', async () => {
    const t = at(MON, '09:00'); // both bays taken by the wash bookings above
    await rejects(callRpc(db, asUser(ownerA), 'owner_create_booking', {
      p_studio_id: demoId, p_service_id: services['Полировка фар'], p_starts_at: t, p_resource_id: bays['Бокс 1'],
      p_name: 'Owner', p_phone: '+79000000100', p_car: '', p_comment: '', p_idempotency_key: randomUUID(),
    }), 'SLOT_TAKEN');
  });
  it('manual booking outside hours is allowed only when explicitly requested', async () => {
    const t = at(MON, '21:00');
    const base = { p_studio_id: demoId, p_service_id: services['Полировка фар'], p_starts_at: t, p_resource_id: null,
      p_name: 'Late', p_phone: '+79000000101', p_car: '', p_comment: '', p_idempotency_key: randomUUID() };
    await rejects(callRpc(db, asUser(ownerA), 'owner_create_booking', base), 'SLOT_UNAVAILABLE');
    const b = await callRpc(db, asUser(ownerA), 'owner_create_booking', { ...base, p_outside_hours: true });
    expect(b.source).toBe('owner');
  });
  it('reschedule keeps the id, refuses occupied time, accepts free time', async () => {
    const b = await callRpc(db, asUser(ownerA), 'owner_create_booking', {
      p_studio_id: demoId, p_service_id: services['Полировка фар'], p_starts_at: at(MON, '17:00'), p_resource_id: bays['Бокс 1'],
      p_name: 'Move me', p_phone: '+79000000102', p_car: '', p_comment: '', p_idempotency_key: randomUUID() });
    await rejects(callRpc(db, asUser(ownerA), 'owner_reschedule_booking', { p_booking_id: b.id, p_starts_at: at(MON, '09:00') }), 'SLOT_TAKEN');
    const moved = await callRpc(db, asUser(ownerA), 'owner_reschedule_booking', { p_booking_id: b.id, p_starts_at: at(MON, '19:00') });
    expect(moved.id).toBe(b.id);
    expect(new Date(moved.starts_at).toISOString()).toBe(at(MON, '19:00'));
  });
  it('re-confirming a cancelled booking fails if its bay was taken meanwhile', async () => {
    const t = at(MON, '18:00');
    const svc = services['Полировка фар'];
    const a = await callRpc(db, asUser(ownerA), 'owner_create_booking', { p_studio_id: demoId, p_service_id: svc, p_starts_at: t, p_resource_id: bays['Бокс 2'],
      p_name: 'First', p_phone: '+79000000103', p_car: '', p_comment: '', p_idempotency_key: randomUUID() });
    await callRpc(db, asUser(ownerA), 'owner_set_booking_status', { p_booking_id: a.id, p_status: 'cancelled' });
    await callRpc(db, asUser(ownerA), 'owner_create_booking', { p_studio_id: demoId, p_service_id: svc, p_starts_at: t, p_resource_id: bays['Бокс 2'],
      p_name: 'Second', p_phone: '+79000000104', p_car: '', p_comment: '', p_idempotency_key: randomUUID() });
    await rejects(callRpc(db, asUser(ownerA), 'owner_set_booking_status', { p_booking_id: a.id, p_status: 'confirmed' }), 'SLOT_TAKEN');
  });
});

describe('gallery', () => {
  it('replacing one image keeps every other item, caption and order', async () => {
    const demoId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).id;
    const add = (n: number) => callRpc(db, asUser(ownerA), 'owner_gallery_add', { p_studio_id: demoId, p_image_path: `${demoId}/img-${n}.jpg`, p_caption: `Работа ${n}`, p_alt: '' });
    const [g1, g2, g3] = [await add(1), await add(2), await add(3)];
    const before = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).gallery;
    const r = await callRpc(db, asUser(ownerA), 'owner_gallery_replace_image', { p_item_id: g2.id, p_image_path: `${demoId}/img-2b.jpg` });
    expect(r.old_path).toBe(`${demoId}/img-2.jpg`);
    const after = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).gallery;
    expect(after.map((g: any) => g.id)).toEqual(before.map((g: any) => g.id));
    expect(after.find((g: any) => g.id === g1.id)).toEqual(before.find((g: any) => g.id === g1.id));
    expect(after.find((g: any) => g.id === g3.id)).toEqual(before.find((g: any) => g.id === g3.id));
    const changed = after.find((g: any) => g.id === g2.id);
    expect(changed.caption).toBe('Работа 2');
    expect(changed.version).toBe(2);
    // a path outside the studio folder is rejected by a check constraint
    await expect(callRpc(db, asUser(ownerA), 'owner_gallery_replace_image', { p_item_id: g2.id, p_image_path: `${randomUUID()}/x.jpg` }))
      .rejects.toMatchObject({ code: '23514' });
    await callRpc(db, asUser(ownerA), 'owner_gallery_reorder', { p_studio_id: demoId, p_ids: [g3.id, g1.id, g2.id] });
    const reordered = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).gallery.map((g: any) => g.id);
    expect(reordered).toEqual([g3.id, g1.id, g2.id]);
    await callRpc(db, asUser(ownerA), 'owner_gallery_delete', { p_item_id: g1.id });
    expect((await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).gallery.map((g: any) => g.id)).toEqual([g3.id, g2.id]);
  });
});

describe('imported services without a known duration', () => {
  it('may be stored hidden, never shown or bookable, and cannot be activated without a duration', async () => {
    const otherId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'other' })).id;
    const draft = await callRpc(db, asUser(ownerB), 'owner_save_service', {
      p_studio_id: otherId, p_resource_ids: [],
      p_service: { title: 'Шиномонтаж', price_note: '1 000 ₽', duration_min: null, duration_days: null, is_active: false },
    });
    expect(draft.duration_min).toBeNull();
    expect((await callRpc(db, anon, 'get_studio_public', { p_slug: 'other' })).services).toEqual([]);
    await rejects(callRpc(db, anon, 'get_available_slots', { p_slug: 'other', p_service_id: draft.id, p_day: MON }), 'NOT_FOUND');
    // Activating it without a duration is refused by the database.
    await expect(callRpc(db, asUser(ownerB), 'owner_save_service', {
      p_studio_id: otherId, p_resource_ids: null, p_service: { id: draft.id, title: 'Шиномонтаж', is_active: true },
    })).rejects.toMatchObject({ code: '23514' });
  });

  it('once given a duration it is bookable, and the booking keeps the fixed price note', async () => {
    const otherId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'other' })).id;
    const svc = (await callRpc(db, asUser(ownerB), 'owner_bundle', { p_studio_id: otherId })).services.find((x: any) => x.title === 'Шиномонтаж');
    await callRpc(db, asUser(ownerB), 'owner_save_service', {
      p_studio_id: otherId, p_resource_ids: [bays['Other bay']],
      p_service: { ...svc, duration_min: 40, is_active: true },
    });
    await db.exec(`insert into public.working_hours(studio_id, weekday, starts, ends) values ('${otherId}', 1, '09:00', '22:00')`);
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'other', p_service_id: svc.id, p_day: MON });
    expect(slots.at(-1).local_time).toBe('21:00'); // 21:00 + 40 min fits before 22:00, 21:30 does not
    const b = await callRpc(db, anon, 'create_booking', client({ p_slug: 'other', p_service_id: svc.id, p_starts_at: slots[0].starts_at }));
    const view = await callRpc(db, anon, 'get_booking', { p_id: b.id, p_token: b.manage_token });
    expect(view.price_note).toBe('1 000 ₽');
  });
});

describe('seed', () => {
  it('re-running the seed does not overwrite live edits', async () => {
    const demoId = (await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' })).id;
    await callRpc(db, asUser(ownerA), 'owner_update_studio', { p_studio_id: demoId, p_patch: { name: 'Studio Renamed', phone: '+70000000000' } });
    await db.exec(readFileSync('supabase/seed.sql', 'utf8'));
    const st = await callRpc(db, anon, 'get_studio_public', { p_slug: 'demo' });
    expect(st.name).toBe('Studio Renamed');
    expect(st.services).toHaveLength(5);
  });
});

describe('timezone / DST', () => {
  let svc: string;
  beforeAll(async () => {
    await db.exec(`
      insert into public.studios(slug, name, timezone, horizon_days, min_lead_min) values ('ny', 'NY', 'America/New_York', 365, 0);
      insert into public.resources(studio_id, name) select id, 'Bay' from public.studios where slug = 'ny';
      insert into public.services(studio_id, title, duration_min, buffer_min) select id, 'Hour', 60, 0 from public.studios where slug = 'ny';
      insert into public.service_resources(studio_id, service_id, resource_id)
        select s.studio_id, s.id, r.id from public.services s join public.resources r on r.studio_id = s.studio_id
         where s.studio_id = (select id from public.studios where slug = 'ny');
      insert into public.working_hours(studio_id, weekday, starts, ends) select id, 7, '00:00', '04:00' from public.studios where slug = 'ny';`);
    svc = (await db.query<any>(`select id from public.services where title = 'Hour'`)).rows[0].id;
  });
  it('spring-forward day: the non-existent hour is skipped, instants stay unique', async () => {
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'ny', p_service_id: svc, p_day: '2027-03-14' });
    expect(slots.map((s: any) => s.local_time)).toEqual(['00:00', '00:30', '01:00', '01:30', '03:00']);
    expect(new Set(slots.map((s: any) => s.starts_at)).size).toBe(slots.length);
    expect(slots[0].starts_at).toMatch(/^2027-03-14T05:00:00/);
  });
  it('fall-back day: the repeated hour is offered twice with different UTC offsets', async () => {
    const slots = await callRpc(db, anon, 'get_available_slots', { p_slug: 'ny', p_service_id: svc, p_day: '2027-11-07' });
    const ones = slots.filter((s: any) => s.local_time === '01:00');
    expect(ones).toHaveLength(2);
    expect(ones.map((s: any) => s.utc_offset_min).sort((a: number, b: number) => a - b)).toEqual([-300, -240]);
    expect(ones[0].starts_at < ones[1].starts_at).toBe(true);
  });
});
