/**
 * Everything the editor of a plan is opened with (HOS-55, U13.14), read together: the plan of a
 * conversion is only adjusted to listings that were read with it, or after it.
 */
import {
    type ConversionAdminDetail,
    type ConversionPlan,
    ConversionPlanSchema,
    type OwnerUnits,
    PriceCurrencyEnum,
    PriceCurrencyEnumSchema
} from '@repo/schemas';
import { onlineManager, type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import {
    accommodationUnitsQueryKeys,
    fetchAccommodationUnits
} from '@/features/accommodations/hooks/useAccommodationUnits';
import { ConversionReadError } from '../utils/conversion-errors';
import { type ConversionListingData, conversionListingQuery } from './useConversionListings';
import { conversionsQueryKeys, isOpenConversion, useConversionQuery } from './useConversions';

/** Listings read at a time. Each one is two requests, and the API limits how many it takes. */
const LISTINGS_AT_ONCE = 5;
/** After a failed reading, what was read since it started is not asked again for this long. */
const ATTEMPT_LIFE_MS = 60_000;

/** A conversion with its listings, as they were at one moment. */
export interface ConversionSnapshot {
    readonly detail: ConversionAdminDetail;
    /** The plan the API proposes for the listings as they are now. */
    readonly proposal: ConversionPlan;
    /** The listings of the conversion, by id. */
    readonly listings: ReadonlyMap<string, ConversionListingData>;
    /** The units of a target that already is a complex or hotel. */
    readonly existing: OwnerUnits | null;
    /** The currency that target sells in. */
    readonly existingCurrency: PriceCurrencyEnum | null;
}

/** What reading everything again gave. Without a snapshot, the conversion cannot be prepared. */
export type SnapshotReading =
    | { readonly ok: true; readonly snapshot: ConversionSnapshot | null }
    | { readonly ok: false; readonly error: unknown };

async function readSnapshot({
    client,
    detail,
    since,
    signal
}: {
    readonly client: QueryClient;
    readonly detail: ConversionAdminDetail;
    /** What was read before this moment is read again. */
    readonly since: number;
    readonly signal: AbortSignal;
}): Promise<ConversionSnapshot | null> {
    const proposal = ConversionPlanSchema.safeParse(detail.proposal);
    const target = detail.listings.find(({ isTarget }) => isTarget);
    if (!isOpenConversion(detail.status) || !proposal.success || !target) return null;

    const staleTime = () => Math.max(0, Date.now() - since);
    const listings = new Map<string, ConversionListingData>();
    for (let start = 0; start < detail.listings.length; start += LISTINGS_AT_ONCE) {
        // Nobody is waiting for the rest.
        signal.throwIfAborted();
        const batch = await Promise.all(
            detail.listings
                .slice(start, start + LISTINGS_AT_ONCE)
                .map(({ id }) =>
                    client.fetchQuery({ ...conversionListingQuery(id), staleTime: staleTime() })
                )
        );
        for (const listing of batch) listings.set(listing.id, listing);
    }
    const existing =
        target.family === 'SINGLE'
            ? null
            : await client.fetchQuery({
                  queryKey: accommodationUnitsQueryKeys.all(target.id),
                  queryFn: ({ signal: unitsSignal }) =>
                      fetchAccommodationUnits({ accommodationId: target.id, signal: unitsSignal }),
                  staleTime: staleTime()
              });
    const currency = listings.get(target.id)?.currency ?? existing?.groups[0]?.currency;
    return {
        detail,
        proposal: proposal.data,
        listings,
        existing,
        existingCurrency: existing
            ? (PriceCurrencyEnumSchema.safeParse(currency).data ?? PriceCurrencyEnum.ARS)
            : null
    };
}

/**
 * Reads a conversion and, when it can be prepared, all its listings. What was in memory from
 * another visit is never used.
 */
export function useConversionSnapshot({ id }: { readonly id: string }) {
    const client = useQueryClient();
    const [openedAt] = useState(() => Date.now());
    // Each visit has its own: a quick return would find the one of the last visit still there.
    const [visit] = useState(() => crypto.randomUUID());
    const attempt = useRef<{ readonly since: number; readonly version: number | null } | null>(
        null
    );
    const conversion = useConversionQuery({ id });
    // A failed reading leaves the old data behind: only its date tells whether it is of this visit.
    const detail = conversion.dataUpdatedAt >= openedAt ? conversion.data : undefined;
    // The same test as the reading: a proposal nobody can read would be waited for forever.
    const canPrepare = useMemo(
        () =>
            detail !== undefined &&
            isOpenConversion(detail.status) &&
            ConversionPlanSchema.safeParse(detail.proposal).success,
        [detail]
    );

    const snapshot = useQuery({
        queryKey: ['accommodation-conversion-snapshot', id, visit],
        queryFn: async ({ signal }) => {
            const last = client.getQueryData<ConversionAdminDetail>(
                conversionsQueryKeys.detail(id)
            );
            if (!last) throw new Error('The conversion was not read');
            const version = last.preparedAt?.getTime() ?? null;
            const now = Date.now();
            // Another plan may count on what changed since: everything is read after it.
            if (
                attempt.current?.version !== version ||
                now - attempt.current.since > ATTEMPT_LIFE_MS
            ) {
                attempt.current = { since: now, version };
            }
            const read = await readSnapshot({
                client,
                detail: last,
                since: attempt.current.since,
                signal
            });
            attempt.current = null;
            return read;
        },
        enabled: canPrepare,
        // It is read when somebody asks, never by itself: the editor does not follow it.
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
        refetchOnReconnect: false,
        retry: false
    });

    /** Reads the conversion and all its listings again. */
    async function readAgain(): Promise<SnapshotReading> {
        // Without a connection the query library would wait for it, maybe for hours.
        if (!onlineManager.isOnline()) return { ok: false, error: new ConversionReadError() };
        const last = await conversion.refetch();
        if (last.isError) return { ok: false, error: last.error };
        const read = await snapshot.refetch();
        if (read.isError) return { ok: false, error: read.error };
        void client.invalidateQueries({ queryKey: conversionsQueryKeys.preview(id) });
        return { ok: true, snapshot: read.data ?? null };
    }

    return { conversion, detail, canPrepare, snapshot, readAgain };
}
