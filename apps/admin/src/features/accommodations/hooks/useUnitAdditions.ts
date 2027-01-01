/**
 * The writes that add something to a complex or hotel: a group, or units of one (HOS-55, U13.3).
 *
 * Repeating one makes a second copy, so an answer that got lost is not left to the person: the
 * units are read again, right after it and before any new attempt, as the form of the owner does.
 * They are read before the first attempt too: the list on the screen may be minutes old, and what
 * somebody else added since then would be taken for what the lost write left.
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
import { withTimeLimit } from '@/lib/api/time-limit';
import { mayHaveHappened, mayStillHappen, UnitWriteError } from '../utils/unit-write-error';
import {
    fetchAccommodationUnits,
    reasonHeaders,
    requireConnection,
    type UnitWriteOptions,
    useRefreshUnits
} from './useAccommodationUnits';

/**
 * The groups as the API has them now.
 *
 * @param input.kind - What to tell when they cannot be read. After a lost write nobody knows what
 *   it left; before the first attempt, nothing was sent
 */
async function readGroups({
    accommodationId,
    kind = 'unconfirmedAddition'
}: {
    readonly accommodationId: string;
    readonly kind?: 'unconfirmedAddition' | 'listUnread';
}): Promise<readonly OwnerListedUnitGroup[]> {
    try {
        return (await fetchAccommodationUnits({ accommodationId })).groups;
    } catch {
        throw new UnitWriteError({ kind });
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
    knownGroupIds: shownGroupIds
}: UnitWriteOptions & {
    /** The groups the person saw when the form was opened. */
    readonly knownGroupIds: readonly string[];
}) {
    const onSettled = useRefreshUnits(accommodationId);
    /** The attempts nobody answered: any of them may have been made. */
    const unanswered = useRef<readonly UnitGroupCreateHttpBody[]>([]);
    /** The groups there were before the first of those attempts. */
    const known = useRef<readonly string[]>([]);
    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async (body: UnitGroupCreateHttpBody): Promise<void> => {
            if (unanswered.current.length === 0) {
                const groups = await readGroups({ accommodationId, kind: 'listUnread' });
                known.current = [...shownGroupIds, ...groups.map(({ id }) => id)];
            } else {
                const groups = await readGroups({ accommodationId });
                const knownGroupIds = known.current;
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
                    route: '/api/v1/admin/accommodations/:id/unit-groups',
                    signal: withTimeLimit()
                });
            } catch (error) {
                if (!mayHaveHappened(error)) throw error;
                unanswered.current = [...unanswered.current, body];
                const groups = await readGroups({ accommodationId });
                const knownGroupIds = known.current;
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
    /** The units the person saw in it when the dialog was opened. */
    readonly knownUnitIds: readonly string[];
}

/** Adds units like the ones of the group, in draft. */
export function useAddUnits({ accommodationId, reason }: UnitWriteOptions) {
    const onSettled = useRefreshUnits(accommodationId);
    /** The groups with an attempt nobody answered, and the units they had before the first one. */
    const unanswered = useRef<ReadonlyMap<string, readonly string[]>>(new Map());

    /** The units of a group, which may have been deleted in the meantime. */
    const unitsOf = (groups: readonly OwnerListedUnitGroup[], groupId: string) =>
        groups.find(({ id }) => id === groupId)?.units ?? [];

    /** Whether the units are there. Another amount means that an earlier attempt was made. */
    async function isAdded({ groupId, count, knownUnitIds }: UnitAdditionInput): Promise<boolean> {
        const units = unitsOf(await readGroups({ accommodationId }), groupId);
        const known = new Set([...knownUnitIds, ...(unanswered.current.get(groupId) ?? [])]);
        const added = units.filter(({ id }) => !known.has(id)).length;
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
            let before = unanswered.current.get(groupId);
            if (before) {
                if (await isAdded(input)) return;
            } else {
                const groups = await readGroups({ accommodationId, kind: 'listUnread' });
                before = unitsOf(groups, groupId).map(({ id }) => id);
            }
            try {
                await fetchApi({
                    path: `/api/v1/admin/accommodations/${accommodationId}/unit-groups/${groupId}/units`,
                    method: 'POST',
                    headers: reasonHeaders(reason),
                    body: { count },
                    schema: OwnerUnitsAddedSchema,
                    route: '/api/v1/admin/accommodations/:id/unit-groups/:groupId/units',
                    signal: withTimeLimit()
                });
            } catch (error) {
                if (!mayHaveHappened(error)) throw error;
                unanswered.current = new Map(unanswered.current).set(groupId, before);
                if (await isAdded(input)) return;
                throw notFound(error);
            }
        },
        onSettled
    });
}
