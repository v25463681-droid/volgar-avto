import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { config } from './config';

// Read the auth result in the URL before supabase-js consumes and clears it:
// a password-reset link lands with "#...type=recovery" or with "#error_code=otp_expired".
const authHash = new URLSearchParams(typeof location === 'undefined' ? '' : location.hash.slice(1));
export const authLinkType = authHash.get('type');           // 'recovery' after a reset link
export const authLinkError = authHash.get('error_code');    // e.g. 'otp_expired'

export const supabase = createClient(config.VITE_SUPABASE_URL, config.VITE_SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'studio-owner-auth' },
});

// ---------------------------------------------------------------------
// Errors: the database raises "CODE: message"; map to stable codes.
// ---------------------------------------------------------------------
export type ApiErrorCode =
  | 'SLOT_TAKEN' | 'SLOT_UNAVAILABLE' | 'IDEMPOTENCY_MISMATCH' | 'VALIDATION' | 'NOT_FOUND'
  | 'FORBIDDEN' | 'UNAUTHENTICATED' | 'CANCEL_NOT_ALLOWED' | 'INVALID_STATE' | 'NETWORK' | 'UNKNOWN';

export class ApiError extends Error {
  constructor(public code: ApiErrorCode, message: string, public detail?: string) { super(message); }
}

const KNOWN: ApiErrorCode[] = ['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'IDEMPOTENCY_MISMATCH', 'VALIDATION', 'NOT_FOUND',
  'FORBIDDEN', 'UNAUTHENTICATED', 'CANCEL_NOT_ALLOWED', 'INVALID_STATE'];

function toApiError(err: { message?: string; code?: string } | null | undefined): ApiError {
  const msg = err?.message ?? 'Unknown error';
  const prefix = msg.split(':')[0].trim() as ApiErrorCode;
  if (KNOWN.includes(prefix)) return new ApiError(prefix, msg, msg.slice(prefix.length + 1).trim());
  if (err?.code === '42501') return new ApiError('FORBIDDEN', msg);
  if (/fetch|network|Failed to fetch|NetworkError|Load failed/i.test(msg)) return new ApiError('NETWORK', msg);
  return new ApiError('UNKNOWN', msg);
}

export async function rpc<T>(fn: string, args: Record<string, unknown>, schema?: z.ZodType<T>): Promise<T> {
  let res;
  try {
    res = await supabase.rpc(fn, args);
  } catch (e) {
    throw new ApiError('NETWORK', (e as Error).message);
  }
  if (res.error) {
    // supabase-js reports fetch failures as an error object with an empty code
    if (!res.error.code && /fetch/i.test(res.error.message)) throw new ApiError('NETWORK', res.error.message);
    throw toApiError(res.error);
  }
  return schema ? schema.parse(res.data) : (res.data as T);
}

// ---------------------------------------------------------------------
// Public schemas
// ---------------------------------------------------------------------
export const ServiceSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  summary: z.string().nullable(),
  description: z.string().nullable(),
  duration_min: z.number().nullable(),
  duration_days: z.number().nullable(),
  price_from: z.number().nullable(),
  price_note: z.string().nullable(),
});
export type Service = z.infer<typeof ServiceSchema>;

const ContentSchema = z.object({
  hero: z.object({
    eyebrow: z.string().nullish(), title: z.string().nullish(), lead: z.string().nullish(),
    image_url: z.string().nullish(), image_alt: z.string().nullish(), backdrop_word: z.string().nullish(),
  }).partial().default({}),
  steps: z.array(z.object({ title: z.string(), text: z.string() })).default([]),
  advantages: z.array(z.object({ title: z.string(), text: z.string(), basis: z.string().nullish() })).default([]),
  promotions: z.array(z.object({ title: z.string(), text: z.string(), valid_until: z.string().nullish() })).default([]),
  policy_url: z.string().nullish(),
  telegram_url: z.string().nullish(),
  booking_note: z.string().nullish(),
  payment_methods: z.array(z.string()).default([]),
  amenities: z.array(z.string()).default([]),
}).partial().passthrough();
export type StudioContent = z.infer<typeof ContentSchema>;

export const StudioPublicSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  map_url: z.string().nullable(),
  messenger_url: z.string().nullable(),
  content: ContentSchema,
  is_demo: z.boolean(),
  horizon_days: z.number(),
  client_cancel_min_hours: z.number(),
  today: z.string(),
  services: z.array(ServiceSchema),
  gallery: z.array(z.object({ id: z.string(), image_path: z.string(), caption: z.string().nullable(), alt: z.string().nullable(), version: z.number() })),
  hours: z.array(z.object({ weekday: z.number(), starts: z.string(), ends: z.string() })),
});
export type StudioPublic = z.infer<typeof StudioPublicSchema>;

export const SlotSchema = z.object({
  starts_at: z.string(), ends_at: z.string(), local_time: z.string(), local_end: z.string(),
  utc_offset_min: z.number(), free: z.number(),
});
export type Slot = z.infer<typeof SlotSchema>;

export const BookingViewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']),
  service_title: z.string(),
  price_from: z.number().nullable(),
  price_note: z.string().nullish(),
  starts_at: z.string(), ends_at: z.string(), local_start: z.string(), local_end: z.string(),
  timezone: z.string(),
  resource_name: z.string(),
  customer_name: z.string(),
  car: z.string().nullable(),
  studio: z.object({ name: z.string(), slug: z.string(), phone: z.string().nullable(), address: z.string().nullable(), map_url: z.string().nullable(), is_demo: z.boolean() }),
  can_cancel: z.boolean(),
  cancel_min_hours: z.number(),
  manage_token: z.string().nullable(),
});
export type BookingView = z.infer<typeof BookingViewSchema>;

export const publicApi = {
  studio: (slug: string) => rpc('get_studio_public', { p_slug: slug }, StudioPublicSchema),
  days: (slug: string, serviceId: string, from: string, to: string) =>
    rpc('get_available_days', { p_slug: slug, p_service_id: serviceId, p_from: from, p_to: to }, z.array(z.string())),
  slots: (slug: string, serviceId: string, day: string) =>
    rpc('get_available_slots', { p_slug: slug, p_service_id: serviceId, p_day: day }, z.array(SlotSchema)),
  createBooking: (args: {
    slug: string; serviceId: string; startsAt: string; name: string; phone: string; car: string;
    comment: string; consent: boolean; idempotencyKey: string;
  }) => rpc('create_booking', {
    p_slug: args.slug, p_service_id: args.serviceId, p_starts_at: args.startsAt, p_name: args.name,
    p_phone: args.phone, p_car: args.car, p_comment: args.comment, p_consent: args.consent,
    p_idempotency_key: args.idempotencyKey,
  }, BookingViewSchema),
  booking: (id: string, token: string) => rpc('get_booking', { p_id: id, p_token: token }, BookingViewSchema),
  cancel: (id: string, token: string) => rpc('cancel_booking', { p_id: id, p_token: token }, BookingViewSchema),
};

export function storageUrl(path: string, version?: number) {
  const { data } = supabase.storage.from(config.VITE_STORAGE_BUCKET).getPublicUrl(path);
  return version ? `${data.publicUrl}?v=${version}` : data.publicUrl;
}
