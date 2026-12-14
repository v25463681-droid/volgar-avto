import { z } from 'zod';
import { rpc, supabase } from '../lib/api';
import { config } from '../lib/config';

export const OwnerServiceSchema = z.object({
  id: z.string(), studio_id: z.string(), title: z.string(), summary: z.string().nullable(), description: z.string().nullable(),
  duration_min: z.number().nullable(), duration_days: z.number().nullable(), buffer_min: z.number(),
  price_from: z.number().nullable(), price_note: z.string().nullable(), is_active: z.boolean(), sort: z.number(),
  resource_ids: z.array(z.string()),
});
export type OwnerService = z.infer<typeof OwnerServiceSchema>;

export const ResourceSchema = z.object({ id: z.string(), name: z.string(), is_active: z.boolean(), sort: z.number() });
export type Resource = z.infer<typeof ResourceSchema>;

export const GalleryItemSchema = z.object({
  id: z.string(), studio_id: z.string(), image_path: z.string(), caption: z.string().nullable(), alt: z.string().nullable(),
  sort: z.number(), version: z.number(),
});
export type GalleryItem = z.infer<typeof GalleryItemSchema>;

export const StudioRowSchema = z.object({
  id: z.string(), slug: z.string(), name: z.string(), timezone: z.string(), phone: z.string().nullable(),
  email: z.string().nullable(), address: z.string().nullable(), map_url: z.string().nullable(), messenger_url: z.string().nullable(),
  content: z.record(z.string(), z.any()), slot_step_min: z.number(), min_lead_min: z.number(), horizon_days: z.number(),
  client_cancel_min_hours: z.number(), is_demo: z.boolean(),
});
export type StudioRow = z.infer<typeof StudioRowSchema>;

export const BundleSchema = z.object({
  studio: StudioRowSchema,
  today: z.string(),
  services: z.array(OwnerServiceSchema),
  resources: z.array(ResourceSchema),
  hours: z.array(z.object({ weekday: z.number(), starts: z.string(), ends: z.string() })),
  exceptions: z.array(z.object({ id: z.string(), day: z.string(), is_closed: z.boolean(), starts: z.string().nullable(), ends: z.string().nullable(), note: z.string().nullable() })),
  gallery: z.array(GalleryItemSchema),
});
export type Bundle = z.infer<typeof BundleSchema>;

export const OwnerBookingSchema = z.object({
  id: z.string(), studio_id: z.string(), service_id: z.string(), resource_id: z.string(),
  starts_at: z.string(), ends_at: z.string(), blocked_until: z.string(),
  status: z.enum(['confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']),
  source: z.enum(['online', 'owner']), customer_name: z.string(), customer_phone: z.string(),
  car: z.string().nullable(), comment: z.string().nullable(), service_title: z.string(),
  resource_name: z.string(), local_start: z.string(), local_end: z.string(), cancelled_by: z.string().nullable(),
});
export type OwnerBooking = z.infer<typeof OwnerBookingSchema>;

export const OwnerSlotSchema = z.object({ starts_at: z.string(), ends_at: z.string(), local_time: z.string(), resource_ids: z.array(z.string()) });
export type OwnerSlot = z.infer<typeof OwnerSlotSchema>;

export const ownerApi = {
  myStudios: () => rpc('my_studios', {}, z.array(z.object({ id: z.string(), slug: z.string(), name: z.string(), role: z.string() }))),
  bundle: (studioId: string) => rpc('owner_bundle', { p_studio_id: studioId }, BundleSchema),
  bookings: (studioId: string, from: string, to: string) =>
    rpc('owner_list_bookings', { p_studio_id: studioId, p_from: from, p_to: to }, z.array(OwnerBookingSchema)),
  slots: (studioId: string, serviceId: string, day: string, excludeBooking?: string) =>
    rpc('owner_slots', { p_studio_id: studioId, p_service_id: serviceId, p_day: day, p_exclude_booking: excludeBooking ?? null }, z.array(OwnerSlotSchema)),
  createBooking: (a: { studioId: string; serviceId: string; startsAt: string; resourceId: string | null; name: string; phone: string; car: string; comment: string; key: string; outsideHours: boolean }) =>
    rpc('owner_create_booking', {
      p_studio_id: a.studioId, p_service_id: a.serviceId, p_starts_at: a.startsAt, p_resource_id: a.resourceId,
      p_name: a.name, p_phone: a.phone, p_car: a.car, p_comment: a.comment, p_idempotency_key: a.key, p_outside_hours: a.outsideHours,
    }),
  reschedule: (bookingId: string, startsAt: string, resourceId: string | null, outsideHours: boolean) =>
    rpc('owner_reschedule_booking', { p_booking_id: bookingId, p_starts_at: startsAt, p_resource_id: resourceId, p_outside_hours: outsideHours }),
  setStatus: (bookingId: string, status: OwnerBooking['status']) => rpc('owner_set_booking_status', { p_booking_id: bookingId, p_status: status }),
  updateStudio: (studioId: string, patch: Record<string, unknown>) => rpc('owner_update_studio', { p_studio_id: studioId, p_patch: patch }),
  saveService: (studioId: string, service: Record<string, unknown>, resourceIds: string[]) =>
    rpc('owner_save_service', { p_studio_id: studioId, p_service: service, p_resource_ids: resourceIds }),
  saveResource: (studioId: string, resource: Record<string, unknown>) => rpc('owner_save_resource', { p_studio_id: studioId, p_resource: resource }),
  saveHours: (studioId: string, hours: { weekday: number; starts: string; ends: string }[]) => rpc('owner_save_hours', { p_studio_id: studioId, p_hours: hours }),
  saveException: (studioId: string, day: string, isClosed: boolean, intervals: { starts: string; ends: string }[] | null, note: string) =>
    rpc('owner_save_exception', { p_studio_id: studioId, p_day: day, p_is_closed: isClosed, p_intervals: intervals, p_note: note || null }),
  galleryAdd: (studioId: string, path: string, caption: string, alt: string) =>
    rpc('owner_gallery_add', { p_studio_id: studioId, p_image_path: path, p_caption: caption, p_alt: alt }),
  galleryUpdate: (id: string, caption: string, alt: string) => rpc('owner_gallery_update', { p_item_id: id, p_caption: caption, p_alt: alt }),
  galleryReplace: (id: string, path: string) => rpc<{ old_path: string }>('owner_gallery_replace_image', { p_item_id: id, p_image_path: path }),
  galleryDelete: (id: string) => rpc<{ old_path: string }>('owner_gallery_delete', { p_item_id: id }),
  galleryReorder: (studioId: string, ids: string[]) => rpc('owner_gallery_reorder', { p_studio_id: studioId, p_ids: ids }),
};

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
/** Upload one file to "<studio_id>/<uuid>.<ext>"; returns the object path. */
export async function uploadImage(studioId: string, file: File) {
  if (!ALLOWED.includes(file.type)) throw new Error('Формат не поддерживается: нужен JPEG, PNG, WebP или AVIF');
  if (file.size > 8 * 1024 * 1024) throw new Error('Файл больше 8 МБ');
  const ext = file.type.split('/')[1].replace('jpeg', 'jpg');
  const path = `${studioId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(config.VITE_STORAGE_BUCKET)
    .upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
  if (error) throw new Error(`Не удалось загрузить файл: ${error.message}`);
  return path;
}
export async function removeImage(path: string) {
  // Best effort: a leftover object is harmless; the DB row is the source of truth.
  await supabase.storage.from(config.VITE_STORAGE_BUCKET).remove([path]);
}
