/**
 * The groups and units of a complex or hotel, for the team (HOS-55, U13.3): the read and the
 * writes of `/api/v1/admin/accommodations/:id/units` and `/unit-groups`.
 *
 * Each write is a support edit: the API registers it, with the reason when there is one. It also
 * changes what the listing derives from its units, so the detail and the list are refreshed. That
 * happens after a failure too: the change may have been made even if its answer was lost.
 */
import {
    OwnerUnitGroupSchema,
    OwnerUnitGroupWithUnitsSchema,
    OwnerUnitSchema,
    OwnerUnitsAddedSchema,
    OwnerUnitsSchema,
    OwnerUnitVisibilitySchema,
    UnitDeletionResponseSchema,
    type UnitGroupCreateHttpBody,
    type UnitGroupPatchHttpBody,
    type UnitUpdateInput,
    type UnitVisibilityHttpBody
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import {
    invalidateAccommodationDetail,
    invalidateAccommodationLists
} from './accommodationQueryKeys';

/** Query keys of the units of a listing. */
export const accommodationUnitsQueryKeys = {
    all: (accommodationId: string) => ['accommodationUnits', accommodationId] as const
};

/** What every write needs. */
export interface UnitWriteOptions {
    readonly accommodationId: string;
    /** Why the team makes the change. It is registered with it; empty sends nothing. */
    readonly reason?: string;
}

/** The longest reason the panel sends: it travels in a header, percent-encoded. */
export const UNIT_REASON_MAX_LENGTH = 500;

/** The header with the reason of the change, as the API reads it. */
function reasonHeaders(reason: string | undefined): Record<string, string> {
    // A lone surrogate, which a cut emoji leaves, cannot be encoded.
    const text = reason?.replace(/\p{Surrogate}/gu, '').trim();
    return text ? { 'x-action-reason': encodeURIComponent(text) } : {};
}

/** Refreshes what a write changed. A success waits for the units, so the next edit starts from them. */
function useRefreshUnits(accommodationId: string) {
    const queryClient = useQueryClient();
    return async (_data: unknown, error: unknown): Promise<void> => {
        void queryClient.invalidateQueries({
            queryKey: invalidateAccommodationDetail(accommodationId)
        });
        void queryClient.invalidateQueries({ queryKey: invalidateAccommodationLists() });
        const units = queryClient.invalidateQueries({
            queryKey: accommodationUnitsQueryKeys.all(accommodationId)
        });
        if (!error) await units;
    };
}

/**
 * Reads the groups with their units and the use of the owner's plan.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.enabled - `false` for a common listing, which the API refuses
 */
export function useAccommodationUnits({
    accommodationId,
    enabled
}: {
    readonly accommodationId: string;
    readonly enabled: boolean;
}) {
    return useQuery({
        queryKey: accommodationUnitsQueryKeys.all(accommodationId),
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/units`,
                schema: OwnerUnitsSchema,
                route: '/api/v1/admin/accommodations/:id/units',
                signal
            });
            return data;
        },
        enabled
    });
}

/** Creates a group with its units, all in draft. */
export function useCreateUnitGroup({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (body: UnitGroupCreateHttpBody) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups`,
                method: 'POST',
                headers: reasonHeaders(reason),
                body,
                schema: OwnerUnitGroupWithUnitsSchema,
                route: '/api/v1/admin/accommodations/:id/unit-groups'
            });
            return data;
        },
        onSettled
    });
}

/** Edits a group over the version that was read. */
export function useUpdateUnitGroup({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            groupId,
            changes
        }: {
            readonly groupId: string;
            readonly changes: UnitGroupPatchHttpBody;
        }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups/${groupId}`,
                method: 'PATCH',
                headers: reasonHeaders(reason),
                body: changes,
                schema: OwnerUnitGroupSchema,
                route: '/api/v1/admin/accommodations/:id/unit-groups/:groupId'
            });
            return data;
        },
        onSettled
    });
}

/** Adds units like the ones of the group, in draft. */
export function useAddUnits({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            groupId,
            count
        }: {
            readonly groupId: string;
            readonly count: number;
        }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups/${groupId}/units`,
                method: 'POST',
                headers: reasonHeaders(reason),
                body: { count },
                schema: OwnerUnitsAddedSchema,
                route: '/api/v1/admin/accommodations/:id/unit-groups/:groupId/units'
            });
            return data;
        },
        onSettled
    });
}

/** Renames a unit or takes it in or out of service. */
export function useUpdateUnit({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            unitId,
            changes
        }: {
            readonly unitId: string;
            readonly changes: UnitUpdateInput;
        }) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/units/${unitId}`,
                method: 'PATCH',
                headers: reasonHeaders(reason),
                body: changes,
                schema: OwnerUnitSchema,
                route: '/api/v1/admin/accommodations/:id/units/:unitId'
            });
            return data;
        },
        onSettled
    });
}

/** Publishes and hides units: all of them or none. */
export function useUnitVisibility({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (body: UnitVisibilityHttpBody) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/units/visibility`,
                method: 'POST',
                headers: reasonHeaders(reason),
                body,
                schema: OwnerUnitVisibilitySchema,
                route: '/api/v1/admin/accommodations/:id/units/visibility'
            });
            return data;
        },
        onSettled
    });
}

/** What a deletion names, and the future occupancy the person was shown. */
export interface UnitDeletionInput {
    readonly id: string;
    /** The one of the last refusal. Without it, only what has no future occupancy is deleted. */
    readonly occupancyToken?: string;
}

/** The query of a deletion. */
function deletionQuery(occupancyToken: string | undefined): string {
    return occupancyToken ? `?occupancyToken=${encodeURIComponent(occupancyToken)}` : '';
}

/** Deletes a unit, and its group when it was the last one. */
export function useDeleteUnit({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, occupancyToken }: UnitDeletionInput) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/units/${id}${deletionQuery(occupancyToken)}`,
                method: 'DELETE',
                headers: reasonHeaders(reason),
                schema: UnitDeletionResponseSchema,
                route: '/api/v1/admin/accommodations/:id/units/:unitId'
            });
            return data;
        },
        onSettled
    });
}

/** Deletes a group with its units and photos. */
export function useDeleteUnitGroup({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({ id, occupancyToken }: UnitDeletionInput) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups/${id}${deletionQuery(occupancyToken)}`,
                method: 'DELETE',
                headers: reasonHeaders(reason),
                schema: UnitDeletionResponseSchema,
                route: '/api/v1/admin/accommodations/:id/unit-groups/:groupId'
            });
            return data;
        },
        onSettled
    });
}
