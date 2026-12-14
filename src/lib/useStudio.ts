import { useQuery } from '@tanstack/react-query';
import { publicApi } from './api';
import { config } from './config';

export const studioKey = (slug: string) => ['studio', slug] as const;

export function useStudio(slug = config.VITE_STUDIO_SLUG) {
  return useQuery({ queryKey: studioKey(slug), queryFn: () => publicApi.studio(slug), staleTime: 60_000 });
}
