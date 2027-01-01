/**
 * The common areas of a complex or hotel, for the team (HOS-55, U13.4): the read and the writes of
 * `/api/v1/admin/accommodations/:id/common-areas`.
 *
 * Each write is a support edit: the API registers it, with the reason when there is one. When its
 * answer gets lost the areas are read again, right after it and before any new attempt, so a change
 * that was made is neither told as failed nor made twice.
 */
import {
    type CommonAreaInput,
    type CommonAreaPatch,
    DeleteResultSchema,
    OwnerCommonAreaSchema,
    type OwnerCommonAreas,
    OwnerCommonAreasSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { fetchApi } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';
import { mayHaveHappened, mayStillHappen, UnitWriteError } from '../utils/unit-write-error';
import { invalidateAccommodationDetail } from './accommodationQueryKeys';
import { accommodationMediaQueryKeys } from './useAccommodationMedia';
import { reasonHeaders, requireConnection, type UnitWriteOptions } from './useAccommodationUnits';

const ROUTE = '/api/v1/admin/accommodations/:id/common-areas';

/** An area with the photos it has. */
export type ListedCommonArea = OwnerCommonAreas['commonAreas'][number];

/** Query keys of the common areas of a listing. */
export const commonAreasQueryKeys = {
    all: (accommodationId: string) => ['accommodationCommonAreas', accommodationId] as const
};

export async function fetchCommonAreas({
    accommodationId,
    signal
}: {
    readonly accommodationId: string;
    readonly signal?: AbortSignal;
}): Promise<readonly ListedCommonArea[]> {
    const { data } = await fetchApi({
        path: `/api/v1/admin/accommodations/${accommodationId}/common-areas`,
        schema: OwnerCommonAreasSchema,
        route: ROUTE,
        signal: withTimeLimit({ signal })
    });
    return data.commonAreas;
}

/**
 * Reads the common areas in order, each with the ids of its visible photos.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.enabled - `false` for a common listing, which the API refuses
 */
export function useCommonAreas({
    accommodationId,
    enabled
}: {
    readonly accommodationId: string;
    readonly enabled: boolean;
}) {
    return useQuery({
        queryKey: commonAreasQueryKeys.all(accommodationId),
        queryFn: ({ signal }) => fetchCommonAreas({ accommodationId, signal }),
        enabled
    });
}

/** A change to the common areas. */
export type CommonAreaChange =
    | { readonly kind: 'create'; readonly data: CommonAreaInput }
    | { readonly kind: 'edit'; readonly areaId: string; readonly changes: CommonAreaPatch }
    | { readonly kind: 'delete'; readonly areaId: string };

/** Whether an area has the values that were sent. An empty text is saved as none. */
function hasValues(area: ListedCommonArea, values: CommonAreaInput | CommonAreaPatch): boolean {
    return Object.entries(values).every(
        ([field, value]) =>
            value === undefined ||
            (area[field as keyof CommonAreaPatch] ?? '') === (value === null ? '' : value)
    );
}

/** The area a lost creation left, or `undefined`. */
function findCreated({
    areas,
    known,
    data
}: {
    readonly areas: readonly ListedCommonArea[];
    readonly known: readonly string[];
    readonly data: CommonAreaInput;
}): ListedCommonArea | undefined {
    return areas.find(
        (area) =>
            !known.includes(area.id) && hasValues(area, { description: '', schedule: '', ...data })
    );
}

/** Whether the areas already are as the change would leave them. */
function isDone({
    areas,
    known,
    change
}: {
    readonly areas: readonly ListedCommonArea[];
    readonly known: readonly string[];
    readonly change: CommonAreaChange;
}): boolean {
    if (change.kind === 'create') {
        return findCreated({ areas, known, data: change.data }) !== undefined;
    }
    const area = areas.find(({ id }) => id === change.areaId);
    if (change.kind === 'delete') return area === undefined;
    return area !== undefined && hasValues(area, change.changes);
}

/** Asks the API for the change. */
async function send({
    accommodationId,
    reason,
    change
}: UnitWriteOptions & { readonly change: CommonAreaChange }): Promise<void> {
    const path = `/api/v1/admin/accommodations/${accommodationId}/common-areas`;
    const shared = { headers: reasonHeaders(reason), signal: withTimeLimit() };
    if (change.kind === 'create') {
        await fetchApi({
            ...shared,
            path,
            method: 'POST',
            body: change.data,
            schema: OwnerCommonAreaSchema,
            route: ROUTE
        });
    } else if (change.kind === 'edit') {
        await fetchApi({
            ...shared,
            path: `${path}/${change.areaId}`,
            method: 'PATCH',
            body: change.changes,
            schema: OwnerCommonAreaSchema,
            route: `${ROUTE}/:areaId`
        });
    } else {
        await fetchApi({
            ...shared,
            path: `${path}/${change.areaId}`,
            method: 'DELETE',
            schema: DeleteResultSchema,
            route: `${ROUTE}/:areaId`
        });
    }
}

/**
 * Creates, edits or deletes an area. Use one per dialog: it remembers the attempts nobody answered
 * until the dialog closes.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.reason - Why the team makes the change
 * @param input.shownAreaIds - The areas the person saw when the dialog was opened
 */
export function useChangeCommonArea({
    accommodationId,
    reason,
    shownAreaIds
}: UnitWriteOptions & { readonly shownAreaIds: readonly string[] }) {
    const queryClient = useQueryClient();
    const unanswered = useRef<readonly CommonAreaChange[]>([]);
    /** The areas there were before the first of those attempts. */
    const known = useRef<readonly string[]>([]);

    /** The areas as the API has them now, or what to tell when they cannot be read. */
    async function read(
        kind: 'unconfirmedAddition' | 'listUnread'
    ): Promise<readonly ListedCommonArea[]> {
        try {
            return await fetchCommonAreas({ accommodationId });
        } catch {
            throw new UnitWriteError({ kind });
        }
    }

    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async (change: CommonAreaChange): Promise<void> => {
            if (unanswered.current.length > 0) {
                const areas = await read('unconfirmedAddition');
                if (isDone({ areas, known: known.current, change })) return;
                for (const earlier of unanswered.current) {
                    if (earlier.kind !== 'create') continue;
                    const made = findCreated({ areas, known: known.current, data: earlier.data });
                    if (!made) continue;
                    throw new UnitWriteError({
                        kind: 'areaAlreadyCreated',
                        params: { name: made.name }
                    });
                }
            } else if (change.kind === 'create') {
                // The list on the screen may be minutes old: what somebody else added since then
                // must not be taken for what this attempt leaves.
                const areas = await read('listUnread');
                known.current = [...shownAreaIds, ...areas.map(({ id }) => id)];
            }
            try {
                await send({ accommodationId, reason, change });
            } catch (error) {
                if (!mayHaveHappened(error)) throw error;
                unanswered.current = [...unanswered.current, change];
                const areas = await read('unconfirmedAddition');
                if (isDone({ areas, known: known.current, change })) return;
                throw new UnitWriteError({
                    kind: mayStillHappen(error) ? 'unconfirmedAddition' : 'notAdded'
                });
            }
        },
        onSettled: async (_data, error) => {
            void queryClient.invalidateQueries({
                queryKey: invalidateAccommodationDetail(accommodationId)
            });
            // The photos of a deleted area stay in the gallery without it.
            void queryClient.invalidateQueries({
                queryKey: accommodationMediaQueryKeys.all(accommodationId)
            });
            const areas = queryClient.invalidateQueries({
                queryKey: commonAreasQueryKeys.all(accommodationId)
            });
            if (!error) await areas;
        }
    });
}
