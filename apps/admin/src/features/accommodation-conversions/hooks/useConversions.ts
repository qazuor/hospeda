/**
 * The conversions of listings into a complex or hotel, for the team (HOS-55, U13.14): the reads and
 * the writes of `/api/v1/admin/accommodations/conversions`.
 */
import {
    ACCOMMODATION_CONVERSION_OPEN_STATUSES,
    type AccommodationConversionStatus,
    type AccommodationConversionTargetFamily,
    type ConversionAdmin,
    ConversionAdminCreateResultSchema,
    type ConversionAdminDetail,
    ConversionAdminDetailSchema,
    ConversionAdminListItemSchema,
    ConversionAdminSchema,
    type ConversionPlan,
    ConversionPreviewResultSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { requireConnection } from '@/features/accommodations/hooks/useAccommodationUnits';
import { mayHaveHappened } from '@/features/accommodations/utils/unit-write-error';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';
import { readApiRefusal } from '@/lib/errors';
import { ConversionReadError, ConversionSaveError } from '../utils/conversion-errors';
import { isSamePlan } from '../utils/plan-fit';

const ROOT = '/api/v1/admin/accommodations/conversions';
const pageSchema = paginatedSchema(ConversionAdminListItemSchema);

/** Rows of a page of the list. */
export const CONVERSIONS_PAGE_SIZE = 20;

/** Query keys of the conversions. */
export const conversionsQueryKeys = {
    all: ['accommodation-conversions'] as const,
    lists: ['accommodation-conversions', 'list'] as const,
    one: (id: string) => ['accommodation-conversions', 'one', id] as const,
    detail: (id: string) => ['accommodation-conversions', 'one', id, 'detail'] as const,
    preview: (id: string) => ['accommodation-conversions', 'one', id, 'preview'] as const
};

/** Whether a conversion is still in progress. A closed one is only read. */
export function isOpenConversion(status: AccommodationConversionStatus): boolean {
    return ACCOMMODATION_CONVERSION_OPEN_STATUSES.some((open) => open === status);
}

/** Whether the owner has the plan already, so saving another one takes it back. */
export function isWithOwner(status: AccommodationConversionStatus): boolean {
    return status === 'SENT' || status === 'ACCEPTED';
}

/** Reads one page of the conversions. */
export function useConversionsQuery({
    status,
    page
}: {
    readonly status: AccommodationConversionStatus | undefined;
    readonly page: number;
}) {
    return useQuery({
        queryKey: [...conversionsQueryKeys.lists, status ?? 'all', page],
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (status) params.set('status', status);
            params.set('page', String(page));
            params.set('pageSize', String(CONVERSIONS_PAGE_SIZE));
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/conversions?${params}`,
                schema: pageSchema,
                route: ROOT,
                signal: withTimeLimit({ signal })
            });
            return data;
        }
    });
}

/** Reads a conversion from the API, whatever the screen has in memory. */
export async function fetchConversion({
    id,
    signal
}: {
    readonly id: string;
    readonly signal?: AbortSignal;
}): Promise<ConversionAdminDetail> {
    const { data } = await fetchApi({
        path: `/api/v1/admin/accommodations/conversions/${id}`,
        schema: ConversionAdminDetailSchema,
        route: `${ROOT}/:id`,
        signal: withTimeLimit({ signal })
    });
    return data;
}

/** Reads a conversion with its listings, its saved plan and the proposal. */
export function useConversionQuery({ id }: { readonly id: string }) {
    return useQuery({
        queryKey: conversionsQueryKeys.detail(id),
        queryFn: ({ signal }) => fetchConversion({ id, signal }),
        staleTime: 0
    });
}

/** Reads the preview of the saved plan from the API. It changes nothing. */
export async function fetchConversionPreview({
    id,
    signal
}: {
    readonly id: string;
    readonly signal?: AbortSignal;
}) {
    const { data } = await fetchApi({
        path: `/api/v1/admin/accommodations/conversions/${id}/preview`,
        schema: ConversionPreviewResultSchema,
        route: `${ROOT}/:id/preview`,
        signal: withTimeLimit({ signal })
    });
    return data;
}

/** Sends, cancels or applies a conversion. None of them takes a body. */
export async function postConversionAction({
    id,
    action
}: {
    readonly id: string;
    readonly action: 'send' | 'cancel' | 'apply';
}): Promise<ConversionAdmin> {
    const { data } = await fetchApi({
        path: `/api/v1/admin/accommodations/conversions/${id}/${action}`,
        method: 'POST',
        schema: ConversionAdminSchema,
        route: `${ROOT}/:id/${action}`,
        signal: withTimeLimit()
    });
    return data;
}

/**
 * Reads what the saved plan would do. It changes nothing.
 *
 * @param input.enabled - Only an open conversion with a saved plan has one
 */
export function useConversionPreviewQuery({
    id,
    enabled
}: {
    readonly id: string;
    readonly enabled: boolean;
}) {
    return useQuery({
        queryKey: conversionsQueryKeys.preview(id),
        queryFn: ({ signal }) => fetchConversionPreview({ id, signal }),
        enabled,
        staleTime: 0,
        // A refusal says that the plan does not fit: asking again answers the same.
        retry: (count, error) => readApiRefusal(error) === null && count < 2
    });
}

/** What opens a conversion. */
export interface StartConversionInput {
    readonly targetId: string;
    /** None when that listing alone becomes a complex or hotel. */
    readonly sourceIds: readonly string[];
    readonly targetFamily: AccommodationConversionTargetFamily;
}

/** Opens a conversion, or finds the one that was open for the same listings. */
export function useStartConversion() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async ({ targetId, sourceIds, targetFamily }: StartConversionInput) => {
            const { data } = await fetchApi({
                path: '/api/v1/admin/accommodations/conversions',
                method: 'POST',
                body: {
                    kind: sourceIds.length > 0 ? 'MERGE' : 'CONVERT',
                    targetId,
                    sourceIds,
                    targetFamily
                },
                schema: ConversionAdminCreateResultSchema,
                route: ROOT,
                signal: withTimeLimit()
            });
            return data;
        },
        onSettled: () =>
            void queryClient.invalidateQueries({ queryKey: conversionsQueryKeys.lists })
    });
}

/** What the person was looking at when they saved. */
export interface PlanBasis {
    readonly preparedAt: Date | null;
    readonly status: AccommodationConversionStatus;
}

/** A plan and the version it was written over. */
export interface SavePlanInput {
    readonly plan: ConversionPlan;
    readonly basis: PlanBasis;
}

/**
 * Saves the plan of a conversion.
 *
 * The API replaces the plan without asking which one was read, so the conversion is read again just
 * before: if somebody else saved, or it moved, nothing is sent and a {@link ConversionSaveError}
 * tells it. What is already saved as it was going to be sent counts as saved. A plan this screen
 * sent without getting a clear answer is its own too: what was written after it is sent over it.
 */
export function useSaveConversionPlan({ id }: { readonly id: string }) {
    const queryClient = useQueryClient();
    /** Plans that may have been saved although nobody answered it. */
    const unconfirmed = useRef<readonly ConversionPlan[]>([]);
    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async ({ plan, basis }: SavePlanInput): Promise<ConversionAdmin> => {
            const now = await fetchConversion({ id }).catch((cause: unknown) => {
                throw new ConversionReadError({ cause });
            });
            if (!isOpenConversion(now.status)) throw new ConversionSaveError({ kind: 'closed' });
            if (now.preparedAt?.getTime() !== basis.preparedAt?.getTime()) {
                if (now.status === 'PREPARED' && isSamePlan(now.plan, plan)) return now;
                const isOwn = unconfirmed.current.some((sent) => isSamePlan(now.plan, sent));
                if (!isOwn) throw new ConversionSaveError({ kind: 'changed' });
            }
            if (now.status !== basis.status && isWithOwner(now.status)) {
                throw new ConversionSaveError({ kind: 'moved', status: now.status });
            }
            try {
                const { data } = await fetchApi({
                    path: `/api/v1/admin/accommodations/conversions/${id}/plan`,
                    method: 'PUT',
                    body: { plan },
                    schema: ConversionAdminSchema,
                    route: `${ROOT}/:id/plan`,
                    signal: withTimeLimit()
                });
                unconfirmed.current = [];
                return data;
            } catch (error) {
                if (mayHaveHappened(error)) unconfirmed.current = [...unconfirmed.current, plan];
                throw error;
            }
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: conversionsQueryKeys.one(id) });
            void queryClient.invalidateQueries({ queryKey: conversionsQueryKeys.lists });
        }
    });
}
