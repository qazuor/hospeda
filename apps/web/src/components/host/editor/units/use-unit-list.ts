/**
 * @file use-unit-list.ts
 * @description The units of one group as the server has them, and the turn to change them (HOS-55):
 * one change at a time, and none while nobody knows how the last one ended.
 */

import type { OwnerListedUnitGroup, OwnerUnit } from '@repo/schemas';
import { useRef, useState } from 'react';
import { accommodationEditApi } from '@/lib/api/endpoints-protected';
import { transformAccommodationEdit } from '@/lib/api/transforms';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { mayHaveHappened } from './unit-write-outcome';

/** What waits for an answer. */
export interface PendingUnitChange {
    readonly kind: 'name' | 'repair' | 'status' | 'add' | 'delete' | 'refresh';
    readonly unitId?: string;
}

/** Options of {@link useUnitList}. */
export interface UseUnitListOptions {
    readonly accommodationId: string;
    readonly groupId: string;
    readonly initialUnits: readonly OwnerUnit[];
    readonly initialPublicationStatus: string;
}

/** Every unit of these groups. */
export function listUnits(groups: readonly OwnerListedUnitGroup[]): readonly OwnerUnit[] {
    return groups.flatMap((group) => group.units);
}

/**
 * Keeps the units of a group and gives the turn to change them.
 *
 * @param options - See {@link UseUnitListOptions}.
 */
export function useUnitList({
    accommodationId,
    groupId,
    initialUnits,
    initialPublicationStatus
}: UseUnitListOptions) {
    const [units, setUnits] = useState(initialUnits);
    const [publicationStatus, setPublicationStatus] = useState(initialPublicationStatus);
    const [pending, setPending] = useState<PendingUnitChange | null>(null);
    /** What to tell while nobody knows how a change ended. */
    const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
    const [isGone, setIsGone] = useState(false);
    // Two taps can come before the page is drawn again: the state alone would let both through.
    const isBusy = useRef(false);

    const isFree = (): boolean => !isBusy.current && unconfirmed === null;

    /** Makes one change, unless another one is running or in doubt. */
    async function run(change: PendingUnitChange, work: () => Promise<void>): Promise<void> {
        if (isBusy.current || (unconfirmed !== null && change.kind !== 'refresh')) return;
        isBusy.current = true;
        setPending(change);
        try {
            await work();
        } finally {
            isBusy.current = false;
            setPending(null);
        }
    }

    /** Shows the units of the group among the ones the server answered. */
    function show(groups: readonly OwnerListedUnitGroup[]): void {
        const group = groups.find(({ id }) => id === groupId);
        setUnits(group?.units ?? []);
        setIsGone(!group);
    }

    /** Reads the units again. `null` when they cannot be read. */
    async function reload(): Promise<readonly OwnerListedUnitGroup[] | null> {
        const result = await unitsApi.list({ accommodationId });
        if (!result.ok) return null;
        show(result.data.groups);
        return result.data.groups;
    }

    /** The status of the listing: billing and other tabs change it too. */
    async function readPublicationStatus(): Promise<string | null> {
        const listing = await accommodationEditApi.getById({ id: accommodationId });
        if (!listing.ok || !listing.data) return null;
        return transformAccommodationEdit({ item: listing.data }).publicationStatus;
    }

    /**
     * How a failed change ended. An error of the network or of the server does not mean that it was
     * not made: only the units tell.
     */
    async function settle({
        error,
        wasMade
    }: {
        readonly error: ApiError;
        readonly wasMade: (units: readonly OwnerUnit[]) => boolean;
    }): Promise<'made' | 'refused' | 'unknown'> {
        const isUnheard = mayHaveHappened(error);
        // A 404 is a unit that another tab deleted: the list on the screen is old.
        if (!isUnheard && error.status !== 404) return 'refused';
        const groups = await reload();
        if (!isUnheard) return 'refused';
        if (!groups) return 'unknown';
        return wasMade(listUnits(groups)) ? 'made' : 'refused';
    }

    return {
        units,
        setUnits,
        publicationStatus,
        setPublicationStatus,
        pending,
        unconfirmed,
        setUnconfirmed,
        isGone,
        isFree,
        run,
        show,
        reload,
        readPublicationStatus,
        settle
    };
}

/** What {@link useUnitList} gives. */
export type UnitListState = ReturnType<typeof useUnitList>;
