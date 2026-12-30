import {
    FEATURE_FLAG_REGISTRY,
    FeatureFlagPublicResponseSchema,
    type KnownFeatureFlagKey
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

const REFRESH_MS = 60_000;

/**
 * Tells whether a feature is on for the signed-in operator.
 *
 * A flag cut in another tab or by another operator is noticed when this tab gets
 * the focus back or, at the latest, a minute later. The panel turns the refetch
 * on focus off for every query, so this one asks for it.
 *
 * @param input.key - A flag declared in the registry.
 * @param input.enabled - `false` asks the API for nothing; what is already read still counts.
 * @returns `isEnabled` (the registry default until there is an answer),
 *   `isLoading` and `error`.
 */
export function useFeatureFlag({
    key,
    enabled = true
}: {
    readonly key: KnownFeatureFlagKey;
    readonly enabled?: boolean;
}) {
    const { data, isLoading, error } = useQuery({
        queryKey: ['feature-flags', 'evaluated'],
        queryFn: async ({ signal }) => {
            const response = await fetchApi({
                path: '/api/v1/admin/feature-flags/evaluated',
                schema: FeatureFlagPublicResponseSchema,
                signal
            });
            return response.data;
        },
        enabled,
        staleTime: REFRESH_MS,
        refetchInterval: REFRESH_MS,
        refetchOnWindowFocus: 'always'
    });

    return {
        isEnabled: data?.[key] ?? FEATURE_FLAG_REGISTRY[key].defaultValue,
        isLoading,
        error
    };
}
