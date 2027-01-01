/**
 * @file use-unit-finder-filters.ts
 * @description Keeps what is set in the unit finder (HOS-55) in step with the address. A page
 * opened from a search starts with what the search asked for, and while the address carries a
 * search it follows each change, so that reloading never brings back a filter that was removed.
 *
 * The address is only rewritten when it already carries a search: a visitor who arrived without
 * one, or who moved on to `#contact` or to another section, keeps the address they have.
 */

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useSettledValue } from '@/hooks/useSettledValue';
import { encodeUnitSearch, isUnitSearchHash, parseUnitSearch } from './search-carryover';
import type { UnitFinderData } from './unit-finder-data';
import {
    NO_FILTERS,
    toUnitFinderFilters,
    toUnitSearch,
    type UnitFinderFilters
} from './unit-finder-filters';

/** Browsers refuse too many changes of the address in a row. */
const WRITE_DELAY_MS = 150;

/** The days of a search are the ones of the place, wherever the visitor is. */
function readToday(): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const read = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? '';
    return `${read('year')}-${read('month')}-${read('day')}`;
}

/** The filters of the finder and where they came from. */
export interface UnitFinderFiltersState {
    readonly filters: UnitFinderFilters;
    /** What the search asked for: still on offer after the visitor removes it. */
    readonly searched: UnitFinderFilters;
    readonly changeFilters: (change: Partial<UnitFinderFilters>) => void;
}

/**
 * The filters of the finder. The first render has none, like the HTML of the server.
 *
 * @param input.data - The listing.
 */
export function useUnitFinderFilters({
    data
}: {
    readonly data: UnitFinderData;
}): UnitFinderFiltersState {
    const [filters, setFilters] = useState(NO_FILTERS);
    const [searched, setSearched] = useState(NO_FILTERS);
    /** Whether the address carried a search the last time it was read. */
    const wasCarried = useRef(false);

    const readAddress = useEffectEvent((): void => {
        const { hash } = window.location;
        const search = parseUnitSearch({ hash, today: readToday() });
        const next = search ? toUnitFinderFilters({ search, data }) : NO_FILTERS;
        // Another anchor of the page, or one that cannot be read, changes nothing. Going back to
        // the page as it was before the search does.
        if (!search && !(hash === '' && wasCarried.current)) return;
        wasCarried.current = search !== null;
        setFilters(next);
        setSearched(next);
    });
    useEffect(() => {
        const handleChange = (): void => readAddress();
        handleChange();
        window.addEventListener('hashchange', handleChange);
        window.addEventListener('popstate', handleChange);
        return () => {
            window.removeEventListener('hashchange', handleChange);
            window.removeEventListener('popstate', handleChange);
        };
    }, []);

    const settled = useSettledValue({ value: filters, delayMs: WRITE_DELAY_MS });
    const { currency } = data;
    useEffect(() => {
        // Nothing was read or changed yet.
        if (settled === NO_FILTERS || !isUnitSearchHash(window.location.hash)) return;
        const search = toUnitSearch({ filters: settled, currency });
        try {
            // The router keeps its own data in the state of the entry.
            window.history.replaceState(
                window.history.state,
                '',
                `#${encodeUnitSearch({ search })}`
            );
        } catch {
            // The address falls behind; what is on screen does not depend on it.
        }
    }, [settled, currency]);

    return {
        filters,
        searched,
        changeFilters: (change) => setFilters((current) => ({ ...current, ...change }))
    };
}
