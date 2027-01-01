/**
 * @file occupancy-release.ts
 * @description Freeing the days of a calendar no longer connected (HOS-4609):
 * which sources a selected range can free, and the request that frees them.
 */

import type { OccupancySourceEnum } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { accommodationOccupancyApi } from '@/lib/api/endpoints-protected';
import { type DateKey, parseDateKey, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { webLogger } from '@/lib/logger';
import type { OccupancyByDate } from './use-occupancy-month';

/** The batch endpoint's `dates` cap. */
const MAX_BATCH_DATES = 366;

const NO_SOURCES: readonly OccupancySourceEnum[] = [];

/**
 * The synced sources the selection can free. Fetched for the whole selection,
 * because a range can reach months that are no longer on screen.
 *
 * @param params.accommodationId - The accommodation being edited.
 * @param params.selection - Selected days, ascending, or `null`.
 * @param params.occupancyByDate - Rows on screen; a reload re-reads the range.
 * @returns The releasable sources present in the selection.
 */
export function useReleasableSources({
    accommodationId,
    selection,
    occupancyByDate
}: {
    readonly accommodationId: string;
    readonly selection: readonly DateKey[] | null;
    readonly occupancyByDate: OccupancyByDate;
}): readonly OccupancySourceEnum[] {
    const [found, setFound] = useState<{
        readonly selection: readonly DateKey[];
        readonly sources: readonly OccupancySourceEnum[];
    } | null>(null);

    // biome-ignore lint/correctness/useExhaustiveDependencies: occupancyByDate is an intentional refetch trigger (month reloaded), not read inside the effect body
    useEffect(() => {
        const first = selection?.[0];
        const last = selection?.at(-1);
        if (!selection || !first || !last) return;

        let cancelled = false;
        const end = parseDateKey({ dateKey: last });
        end.setDate(end.getDate() + 1);

        const load = async (): Promise<void> => {
            try {
                const result = await accommodationOccupancyApi.list({
                    id: accommodationId,
                    from: first,
                    to: toDateKey({ date: end })
                });
                if (cancelled || !result.ok) return;
                const selected = new Set(selection);
                const sources = result.data.occupancy
                    .filter((row) => row.isReleasable === true && selected.has(row.date))
                    .map((row) => row.source);
                setFound({ selection, sources: [...new Set(sources)] });
            } catch (err: unknown) {
                webLogger.warn('[CalendarSection] releasable range error:', err);
            }
        };
        void load();

        return () => {
            cancelled = true;
        };
    }, [accommodationId, selection, occupancyByDate]);

    // An answer for a previous selection never applies to the current one.
    return found && found.selection === selection ? found.sources : NO_SOURCES;
}

/** Outcome of {@link releaseOccupancy}. */
export type ReleaseOccupancyResult =
    | { readonly ok: true; readonly reconnected: boolean }
    | { readonly ok: false; readonly error: { readonly message: string; readonly code?: string } };

/**
 * Frees the named synced sources on some days.
 *
 * @param params - Accommodation, days and sources to free.
 * @returns `reconnected: true` when a named source's rows survived, which means
 *   the server found its calendar connected again and deleted none of them.
 */
export async function releaseOccupancy({
    accommodationId,
    dates,
    sources
}: {
    readonly accommodationId: string;
    readonly dates: readonly DateKey[];
    readonly sources: readonly OccupancySourceEnum[];
}): Promise<ReleaseOccupancyResult> {
    let reconnected = false;
    // A synced event can outlast the endpoint's per-request date cap.
    for (let i = 0; i < dates.length; i += MAX_BATCH_DATES) {
        const result = await accommodationOccupancyApi.batchToggle({
            id: accommodationId,
            dates: dates.slice(i, i + MAX_BATCH_DATES),
            isBlocked: false,
            sources
        });
        if (!result.ok) return { ok: false, error: result.error };
        reconnected ||= result.data.occupancy.some((row) => sources.includes(row.source));
    }
    return { ok: true, reconnected };
}
