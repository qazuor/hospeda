import {
    createSingleItemResponseSchema,
    type FeatureFlagAdmin,
    FeatureFlagAdminSchema,
    type FeatureFlagToggleHttp
} from '@repo/schemas';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { FLAG_STATE_QUERY, type FlagStateFilter } from '../lib/flag-state';

/** Root of every flag query, the evaluated flags of `useFeatureFlag` included. */
const FLAGS_KEY = ['feature-flags'] as const;
const FLAG_LISTS_KEY = [...FLAGS_KEY, 'list'] as const;

const FeatureFlagPageSchema = paginatedSchema(FeatureFlagAdminSchema);
const FeatureFlagDetailSchema = createSingleItemResponseSchema(FeatureFlagAdminSchema);
type FeatureFlagPage = z.infer<typeof FeatureFlagPageSchema>;

/** Reads a single flag, validating the data inside the API success envelope. */
export function useFeatureFlagDetail({ id }: { readonly id: string }) {
    return useQuery({
        queryKey: ['feature-flag', id],
        queryFn: async ({ signal }) => {
            const response = await fetchApi({
                path: `/api/v1/admin/feature-flags/${id}`,
                schema: FeatureFlagDetailSchema.shape.data,
                signal
            });
            return response.data;
        }
    });
}

/** What narrows the flag list. */
export interface FeatureFlagListFilters {
    readonly page: number;
    readonly pageSize: number;
    /** Part of the key or the description. */
    readonly q?: string;
    readonly status?: FlagStateFilter;
}

/**
 * Reads one page of the flag list. The previous page stays while the next one loads.
 *
 * @param filters - Page, search and state.
 */
export function useFeatureFlagList({ page, pageSize, q, status }: FeatureFlagListFilters) {
    const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        ...(q && { search: q }),
        ...(status && FLAG_STATE_QUERY[status])
    }).toString();

    return useQuery({
        queryKey: [...FLAG_LISTS_KEY, params],
        queryFn: async ({ signal }) => {
            const response = await fetchApi({
                path: `/api/v1/admin/feature-flags?${params}`,
                schema: FeatureFlagPageSchema,
                signal
            });
            return response.data;
        },
        placeholderData: keepPreviousData
    });
}

/** Cuts or reactivates a flag. The caller shows the error. */
export function useToggleFeatureFlag() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, ...body }: FeatureFlagToggleHttp & { readonly id: string }) => {
            const response = await fetchApi({
                path: `/api/v1/admin/feature-flags/${id}/toggle`,
                method: 'POST',
                body,
                schema: FeatureFlagAdminSchema
            });
            return response.data;
        },
        onSuccess: (saved: FeatureFlagAdmin) => {
            // The saved flag goes to the lists at once: if the reload fails, what stays on
            // screen is still what the API confirmed.
            queryClient.setQueriesData<FeatureFlagPage>(
                { queryKey: FLAG_LISTS_KEY },
                (current) =>
                    current && {
                        ...current,
                        items: current.items.map((flag) => (flag.id === saved.id ? saved : flag))
                    }
            );
            void queryClient.invalidateQueries({ queryKey: ['feature-flag', saved.id] });
        },
        // After a failure too: the answer may have been lost with the change already saved.
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: FLAGS_KEY });
        },
        meta: { errorNotice: 'silent' }
    });
}
