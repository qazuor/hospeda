import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** The three listing collections with the admin takedown endpoint. */
export type ReputationCollection = 'accommodations' | 'venues' | 'experiences';

const disableSchema = z.object({ disabled: z.number().int().nonnegative() });

/** Hides external links and reviews through the audited admin endpoint. */
export function useDisableExternalReputation({
    collection,
    id
}: {
    readonly collection: ReputationCollection;
    readonly id: string;
}) {
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async () =>
            (
                await fetchApi({
                    path: `/api/v1/admin/${collection}/${encodeURIComponent(id)}/external-reputation/disable`,
                    method: 'POST',
                    schema: disableSchema
                })
            ).data
    });
}
