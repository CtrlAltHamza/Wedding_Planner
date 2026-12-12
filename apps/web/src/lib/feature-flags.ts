import { useQuery } from '@tanstack/react-query';
import { featureFlagsSchema } from '@wedding-planner/shared';
import { api } from './api';
export function useFeatureFlags(weddingId: string) {
  return useQuery({
    queryKey: ['flags', weddingId],
    queryFn: async ({ signal }) =>
      featureFlagsSchema.parse(await api('/api/weddings/' + weddingId + '/flags', { signal })),
    staleTime: 30000,
  });
}
