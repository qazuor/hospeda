/**
 * The writes that add something to a complex or hotel: a group, or units of one (HOS-55, U13.3).
 *
 * Repeating one makes a second copy, so an answer that got lost is not left to the person: the
 * units are read again, right after it and before any new attempt, as the form of the owner does.
 */
import {
    findCreatedUnitGroup,
    type OwnerListedUnitGroup,
    OwnerUnitGroupWithUnitsSchema,
    OwnerUnitsAddedSchema,
    type UnitGroupCreateHttpBody
} from '@repo/schemas';
import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { fetchApi } from '@/lib/api/client';
import { mayHaveHappened, mayStillHappen, UnitWriteError } from '../utils/unit-write-error';
import {
    fetchAccommodationUnits,
    reasonHeaders,
    requireConnection,
    type UnitWriteOptions,
    useRefreshUnits
} from './useAccommodationUnits';

/** The groups as the API has them now. Without them nobody knows what the lost write left. */
async function readGroups(accommodationId: string): Promise<readonly OwnerListedUnitGroup[]> {
    try {
        return (await fetchAccommodationUnits({ accommodationId })).groups;
    } catch {
        throw new UnitWriteError({ kind: 'unconfirmedAddition' });
    }
}

/** What to say when the units were read and what was asked for is not there. */
function notFound(error: unknown): UnitWriteError {
    return new UnitWriteError({
        kind: mayStillHappen(error) ? 'unconfirmedAddition' : 'notAdded'
    });
}

/** Creates a group with its units, all in draft. */
export function useCreateUnitGroup({
    accommodationId,
    reason,
    knownGroupIds
}: UnitWriteOptions & {
    /** The groups there were before the first attempt. */
    readonly knownGroupIds: readonly string[];
}) {
    const onSettled = useRefreshUnits(accommodationId);
    /** The attempts nobody answered: any of them may have been made. */
    const unanswered = useRef<readonly UnitGroupCreateHttpBody[]>([]);
    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async (body: UnitGroupCreateHttpBody): Promise<void> => {
            if (unanswered.current.length > 0) {
                const groups = await readGroups(accommodationId);
                if (findCreatedUnitGroup({ groups, knownGroupIds, requests: [body] })) return;
                const requests = unanswered.current;
                const earlier = findCreatedUnitGroup({ groups, knownGroupIds, requests });
                if (earlier) {
                    throw new UnitWriteError({
                        kind: 'groupAlreadyCreated',
                        params: { name: earlier.name }
                    });
                }
            }
            try {
                await fetchApi({
                    path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups`,
                    method: 'POST',
                    headers: reasonHeaders(reason),
                    body,
                    schema: OwnerUnitGroupWithUnitsSchema,
                    route: '/api/v1/admin/accommodations/:id/unit-groups'
                });
            } catch (error) {
                if (!mayHaveHappened(error)) throw error;
                unanswered.current = [...unanswered.current, body];
                const groups = await readGroups(accommodationId);
                if (findCreatedUnitGroup({ groups, knownGroupIds, requests: [body] })) return;
                throw notFound(error);
            }
        },
        onSettled
    });
}

/** Units to add to a group. */
export interface UnitAdditionInput {
    readonly groupId: string;
    readonly count: number;
    /** The units it had before the first attempt. */
    readonly knownUnitIds: readonly string[];
}

/** Adds units like the ones of the group, in draft. */
export function useAddUnits({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    /** The groups with an attempt nobody answered. */
    const unanswered = useRef<ReadonlySet<string>>(new Set());

    /** Whether the units are there. Another amount means that an earlier attempt was made. */
    async function isAdded({ groupId, count, knownUnitIds }: UnitAdditionInput): Promise<boolean> {
        const groups = await readGroups(accommodationId);
        const units = groups.find(({ id }) => id === groupId)?.units ?? [];
        const added = units.filter(({ id }) => !knownUnitIds.includes(id)).length;
        if (added > 0 && added !== count) {
            throw new UnitWriteError({ kind: 'unitsAlreadyAdded', params: { count: added } });
        }
        return added > 0;
    }

    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async (input: UnitAdditionInput): Promise<void> => {
            const { groupId, count } = input;
            if (unanswered.current.has(groupId) && (await isAdded(input))) return;
            try {
                await fetchApi({
                    path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups/${groupId}/units`,
                    method: 'POST',
                    headers: reasonHeaders(reason),
                    body: { count },
                    schema: OwnerUnitsAddedSchema,
                    route: '/api/v1/admin/accommodations/:id/unit-groups/:groupId/units'
                });
            } catch (error) {
                if (!mayHaveHappened(error)) throw error;
                unanswered.current = new Set([...unanswered.current, groupId]);
                if (await isAdded(input)) return;
                throw notFound(error);
            }
        },
        onSettled
    });
}
