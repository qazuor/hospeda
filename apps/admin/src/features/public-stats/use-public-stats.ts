/**
 * Query hooks of the public stats admin page (HOS-3217): the raw latest
 * snapshot and the preview of an unsaved config.
 */

import type {
    PublicStatsConfigValue,
    PublicStatsLatestResponse,
    PublicStatsPublicResponse,
    PublicStatsRange
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Query-key factory. */
export const publicStatsQueryKeys = {
    latest: (range: PublicStatsRange) => ['public-stats', 'latest', range] as const,
    preview: (range: PublicStatsRange, config: PublicStatsConfigValue) =>
        ['public-stats', 'preview', range, config] as const
} as const;

/**
 * Raw (exact) latest snapshot of a range.
 *
 * @param input.range - Preset range
 */
export function usePublicStatsLatest({ range }: { readonly range: PublicStatsRange }) {
    return useQuery({
        queryKey: publicStatsQueryKeys.latest(range),
        queryFn: async (): Promise<PublicStatsLatestResponse> => {
            const response = await fetchApi<{ data: PublicStatsLatestResponse }>({
                path: `/api/v1/admin/public-stats/latest?range=${encodeURIComponent(range)}`
            });
            return response.data.data;
        }
    });
}

/**
 * What the public page would show for `config`, computed by the API with the
 * same policy function the public endpoint uses. Disabled while `config` is null
 * (an invalid form). Keeps the previous answer while a new one loads.
 *
 * @param input.range - Preset range
 * @param input.config - Valid config to preview, or null
 */
export function usePublicStatsPreview({
    range,
    config
}: {
    readonly range: PublicStatsRange;
    readonly config: PublicStatsConfigValue | null;
}) {
    return useQuery({
        queryKey: config
            ? publicStatsQueryKeys.preview(range, config)
            : ['public-stats', 'preview'],
        enabled: config !== null,
        placeholderData: keepPreviousData,
        queryFn: async (): Promise<PublicStatsPublicResponse> => {
            const response = await fetchApi<{ data: PublicStatsPublicResponse }>({
                path: '/api/v1/admin/public-stats/preview',
                method: 'POST',
                body: { config, range }
            });
            return response.data.data;
        }
    });
}
