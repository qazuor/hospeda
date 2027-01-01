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
import { readAddressSearch, recallUnitSearch, rememberUnitSearch } from './page-unit-search';
import { encodeUnitSearch, isUnitSearchHash, type UnitSearch } from './search-carryover';
import type { UnitFinderData } from './unit-finder-data';
import {
    NO_FILTERS,
    toUnitFinderFilters,
    toUnitSearch,
    type UnitFinderFilters
} from './unit-finder-filters';

/** Browsers refuse too many changes of the address in a row. */
const WRITE_DELAY_MS = 150;

/** The filters of the finder and where they came from. */
export interface UnitFinderFiltersState {
    readonly filters: UnitFinderFilters;
    /** What the search asked for: still on offer after the visitor removes it. */
    readonly searched: UnitFinderFilters;
    /** Whether the address was read: until then the filters say nothing. */
    readonly isReady: boolean;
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
    const [isReady, setIsReady] = useState(false);
    /** Whether the address carried a search the last time it was read. */
    const wasCarried = useRef(false);

    const applySearch = useEffectEvent((search: UnitSearch | null): void => {
        const { hash } = window.location;
        const next = search ? toUnitFinderFilters({ search, data }) : NO_FILTERS;
        // Another anchor of the page, or one that cannot be read, changes nothing. Going back to
        // the page as it was before the search does.
        if (!search && !(hash === '' && wasCarried.current)) return;
        wasCarried.current = search !== null && isUnitSearchHash(hash);
        setFilters(next);
        setSearched(next);
    });
    useEffect(() => {
        // The visitor may have moved on to another anchor before the finder started.
        applySearch(recallUnitSearch());
        setIsReady(true);
        const handleChange = (): void => applySearch(readAddressSearch());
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
        if (settled === NO_FILTERS) return;
        const hash = `#${encodeUnitSearch({ search: toUnitSearch({ filters: settled, currency }) })}`;
        rememberUnitSearch({ hash });
        if (!isUnitSearchHash(window.location.hash)) return;
        try {
            // The router keeps its own data in the state of the entry.
            window.history.replaceState(window.history.state, '', hash);
        } catch {
            // The address falls behind; what is on screen does not depend on it.
        }
    }, [settled, currency]);

    return {
        filters,
        searched,
        isReady,
        changeFilters: (change) => setFilters((current) => ({ ...current, ...change }))
    };
}
