/**
 * Whether an account can have a complex or hotel (HOS-55, U13.4). The function is turned on for each
 * owner, so what the form of a new listing offers depends on the owner that was chosen.
 */
import { AccommodationFamilyAvailabilitySchema } from '@repo/schemas';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';

const ROUTE = '/api/v1/admin/accommodations/family-availability';
const ALL = 'accommodationFamilyAvailability';

/** What is known about the chosen owner. */
export type FamilyAvailability = 'noOwner' | 'checking' | 'unknown' | 'available' | 'unavailable';

/**
 * Asks whether the chosen owner can have a complex or hotel.
 *
 * @param input.ownerId - The owner, or nothing while none was chosen
 * @returns What is known, and how to ask again after the API refused a creation
 */
export function useFamilyAvailability({ ownerId }: { readonly ownerId: string | undefined }): {
    readonly availability: FamilyAvailability;
    readonly askAgain: () => void;
} {
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: [ALL, ownerId] as const,
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: `${ROUTE}?ownerId=${encodeURIComponent(ownerId ?? '')}`,
                schema: AccommodationFamilyAvailabilitySchema,
                route: ROUTE,
                signal: withTimeLimit({ signal })
            });
            return data.isAvailable;
        },
        enabled: Boolean(ownerId),
        staleTime: 30_000,
        refetchInterval: ({ state }) => (state.status === 'error' ? 15_000 : false)
    });

    const known = (): FamilyAvailability => {
        if (!ownerId) return 'noOwner';
        if (query.data !== undefined) return query.data ? 'available' : 'unavailable';
        return query.isError ? 'unknown' : 'checking';
    };
    return {
        availability: known(),
        askAgain: () => void queryClient.resetQueries({ queryKey: [ALL, ownerId] })
    };
}
