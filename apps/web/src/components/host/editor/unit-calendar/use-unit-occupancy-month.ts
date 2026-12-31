/**
 * @file use-unit-occupancy-month.ts
 * @description The month on screen in the calendar of a complex or hotel (HOS-55), with its units
 * and occupied nights. Like `use-occupancy-month.ts`, it never goes before the current month.
 */

import type { AccommodationOccupancy, OwnerListedUnitGroup } from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import { accommodationOccupancyApi } from '@/lib/api/endpoints-protected';
import { unitsApi } from '@/lib/api/unit-endpoints';
import {
    addMonths,
    compareMonths,
    getMonthGridRange,
    getStartOfMonth,
    toDateKey
} from '@/lib/calendar/occupancy-calendar-grid';
import { fetchOccupancyWithContinuation } from '@/lib/calendar/occupancy-range-fetch';
import { reachesDay } from '@/lib/calendar/unit-occupancy-bars';
import { webLogger } from '@/lib/logger';

/** What {@link useUnitOccupancyMonth} returns. */
export interface UnitOccupancyMonth {
    /** First day of the month on screen. */
    readonly viewedMonth: Date;
    /** False on the current month. */
    readonly canGoPrev: boolean;
    /** The groups with their units, the last time they were read. `null` until then. */
    readonly groups: readonly OwnerListedUnitGroup[] | null;
    /**
     * The nights of the month on screen, and the rest of the stays that cross its edges. `null`
     * while they are read or when they could not be: a month is never drawn free by mistake.
     */
    readonly rows: readonly AccommodationOccupancy[] | null;
    readonly isLoading: boolean;
    readonly loadError: boolean;
    readonly goPrev: () => void;
    readonly goNext: () => void;
    /** Reads the units and the month again. */
    readonly reload: () => void;
}

/** What was read, and for which month and attempt. */
interface Answer {
    readonly month: Date;
    readonly attempt: number;
    readonly rows: readonly AccommodationOccupancy[] | null;
}

/** The units, and the attempt that read them. */
interface ReadGroups {
    readonly attempt: number;
    readonly groups: readonly OwnerListedUnitGroup[];
}

/** Reads the nights of a month. `null` when it fails or is cancelled. */
function fetchMonth({
    accommodationId,
    month,
    isCancelled
}: {
    readonly accommodationId: string;
    readonly month: Date;
    readonly isCancelled: () => boolean;
}): Promise<readonly AccommodationOccupancy[] | null> {
    const { first, last } = getMonthGridRange({ month });
    const shown = { firstKey: toDateKey({ date: first }), lastKey: toDateKey({ date: last }) };
    return fetchOccupancyWithContinuation({
        first,
        last,
        isCancelled,
        isContinued: ({ rows, edgeKey }) => reachesDay({ rows, edgeKey, ...shown }),
        list: async ({ from, to }) => {
            const result = await accommodationOccupancyApi.list({ id: accommodationId, from, to });
            if (result.ok) return { ok: true, rows: result.data.occupancy };
            webLogger.warn('[UnitCalendarSection] occupancy failed:', result.error);
            return { ok: false };
        }
    });
}

/**
 * Holds the month on screen and reads its units and nights.
 *
 * @param input.accommodationId - The complex or hotel
 */
export function useUnitOccupancyMonth({
    accommodationId
}: {
    readonly accommodationId: string;
}): UnitOccupancyMonth {
    const [minMonth] = useState(() => getStartOfMonth({ date: new Date() }));
    const [viewedMonth, setViewedMonth] = useState(minMonth);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<Answer | null>(null);
    const [read, setRead] = useState<ReadGroups | null>(null);
    const needsGroups = read?.attempt !== attempt;

    // biome-ignore lint/correctness/useExhaustiveDependencies: `needsGroups` turns false because of this very read; it must not start another one
    useEffect(() => {
        let cancelled = false;
        const load = async (): Promise<void> => {
            let rows: readonly AccommodationOccupancy[] | null = null;
            try {
                const [units, nights] = await Promise.all([
                    needsGroups ? unitsApi.list({ accommodationId }) : null,
                    fetchMonth({
                        accommodationId,
                        month: viewedMonth,
                        isCancelled: () => cancelled
                    })
                ]);
                if (cancelled) return;
                if (units?.ok) setRead({ attempt, groups: units.data.groups });
                if (units?.ok === false) {
                    webLogger.warn('[UnitCalendarSection] units failed:', units.error);
                } else {
                    rows = nights;
                }
            } catch (error: unknown) {
                if (cancelled) return;
                webLogger.warn('[UnitCalendarSection] load error:', error);
            }
            setAnswer({ month: viewedMonth, attempt, rows });
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [accommodationId, viewedMonth, attempt]);

    const goPrev = useCallback(() => {
        setViewedMonth((current) =>
            compareMonths({ a: current, b: minMonth }) > 0
                ? addMonths({ date: current, delta: -1 })
                : current
        );
    }, [minMonth]);
    const goNext = useCallback(() => {
        setViewedMonth((current) => addMonths({ date: current, delta: 1 }));
    }, []);
    const reload = useCallback(() => setAttempt((current) => current + 1), []);

    const isLoading = answer?.month !== viewedMonth || answer.attempt !== attempt;
    const rows = isLoading ? null : answer.rows;
    return {
        viewedMonth,
        canGoPrev: compareMonths({ a: viewedMonth, b: minMonth }) > 0,
        groups: read?.groups ?? null,
        rows,
        isLoading,
        loadError: !isLoading && rows === null,
        goPrev,
        goNext,
        reload
    };
}
