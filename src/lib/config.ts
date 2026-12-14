import { z } from 'zod';

// Build-time configuration. Business content (name, services, media,
// contacts) is NOT here: it lives in the database and is edited by the owner.
const schema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(10),
  VITE_STUDIO_SLUG: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/).default('demo'),
  VITE_STORAGE_BUCKET: z.string().default('gallery'),
});

const parsed = schema.safeParse(import.meta.env);
if (!parsed.success) {
  // Fail loudly in dev; the message is shown by main.tsx.
  console.error('Invalid environment configuration', parsed.error.flatten().fieldErrors);
}

export const config = parsed.success
  ? parsed.data
  : { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: 'missing-anon-key', VITE_STUDIO_SLUG: 'demo', VITE_STORAGE_BUCKET: 'gallery' };
export const configError = parsed.success ? null : parsed.error.issues.map((i) => i.path.join('.')).join(', ');
