/**
 * Cloudinary usage feature hooks (HOS-2952).
 *
 * @module features/cloudinary-usage/hooks
 */
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import type { CloudinaryUsageStatus } from './types';

/** Query keys of the Cloudinary usage feature. */
export const cloudinaryUsageQueryKeys = {
    all: ['cloudinary-usage'] as const,
    status: () => [...cloudinaryUsageQueryKeys.all, 'status'] as const
};

/**
 * Fetches the latest Cloudinary usage reading and alert state.
 *
 * @returns The status payload.
 */
async function fetchCloudinaryUsage(): Promise<CloudinaryUsageStatus> {
    const result = await fetchApi<{ success: boolean; data: CloudinaryUsageStatus }>({
        path: '/api/v1/admin/system/cloudinary-usage'
    });
    return result.data.data;
}

/**
 * Reads the Cloudinary usage status. The reading changes at most hourly (cron), so a
 * five-minute refetch is plenty.
 *
 * @returns The TanStack Query result.
 */
export function useCloudinaryUsageQuery() {
    return useQuery({
        queryKey: cloudinaryUsageQueryKeys.status(),
        queryFn: fetchCloudinaryUsage,
        refetchInterval: 5 * 60 * 1000
    });
}
